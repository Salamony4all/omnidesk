param(
    [Parameter(Mandatory = $false)]
    [string]$PayloadBase64
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

if ($env:OMNIDESK_PAYLOAD_JSON) {
    $jsonText = $env:OMNIDESK_PAYLOAD_JSON
} elseif ($PayloadBase64) {
    $jsonText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($PayloadBase64))
} else {
    $jsonText = '{}'
}
$payload = $jsonText | ConvertFrom-Json

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class OmniDeskUiaActionWin32 {
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    public class TopWindowEntry {
        public IntPtr Handle;
        public string Title;
        public string ProcessName;
        public bool Minimized;
    }

    public static List<TopWindowEntry> ListTopWindows() {
        var list = new List<TopWindowEntry>();
        EnumWindows(delegate (IntPtr hWnd, IntPtr lParam) {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (string.IsNullOrWhiteSpace(title)) return true;
            uint pidUint = 0;
            GetWindowThreadProcessId(hWnd, out pidUint);
            string procName = "";
            try { procName = Process.GetProcessById((int)pidUint).ProcessName; } catch {}
            list.Add(new TopWindowEntry {
                Handle = hWnd,
                Title = title,
                ProcessName = procName,
                Minimized = IsIconic(hWnd)
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
"@

function Find-TargetWindow([string]$Needle) {
    if ([string]::IsNullOrWhiteSpace($Needle)) { return $null }
    return [OmniDeskUiaActionWin32]::ListTopWindows() | Where-Object {
        $_.Title.IndexOf($Needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        $_.ProcessName.IndexOf($Needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    } | Select-Object -First 1
}

$windowTitle = [string]$payload.window_title
$name = [string]$payload.name
$controlType = [string]$payload.control_type
$action = [string]$payload.action
$text = [string]$payload.text
$targetX = if ($null -ne $payload.x) { [int]$payload.x } else { $null }
$targetY = if ($null -ne $payload.y) { [int]$payload.y } else { $null }

$window = Find-TargetWindow $windowTitle
if (-not $window) {
    [ordered]@{ ok = $false; summary = "No open window matched '$windowTitle'." } | ConvertTo-Json -Compress
    exit 0
}
if ($window.Minimized) {
    [ordered]@{ ok = $false; summary = "Window '$($window.Title)' is minimized." } | ConvertTo-Json -Compress
    exit 0
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($window.Handle)
$descendants = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$matches = @()
for ($i = 0; $i -lt $descendants.Count; $i++) {
    $el = $descendants.Item($i)
    $elName = [string]$el.Current.Name
    $elType = ([string]$el.Current.ControlType.ProgrammaticName) -replace '^ControlType\.', ''
    if ($elName -ne $name) { continue }
    if ($controlType -and $elType -ne $controlType) { continue }
    $rect = $el.Current.BoundingRectangle
    if ($null -ne $targetX -and $null -ne $targetY) {
        if ([Math]::Abs([int]$rect.X - $targetX) -gt 16 -or [Math]::Abs([int]$rect.Y - $targetY) -gt 16) { continue }
    }
    $matches += $el
}

if ($matches.Count -ne 1) {
    [ordered]@{ ok = $false; summary = "UI Automation match for '$name' was not unique." } | ConvertTo-Json -Compress
    exit 0
}

$target = $matches[0]
if ([bool]$target.Current.IsPassword -and $action -eq 'set_value') {
    [ordered]@{ ok = $false; summary = 'Refused to set a password field through UI Automation.' } | ConvertTo-Json -Compress
    exit 0
}

try {
    switch ($action) {
        'invoke' {
            $pattern = $null
            if (-not $target.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
                throw "Element '$name' does not advertise Invoke."
            }
            $pattern.Invoke()
        }
        'toggle' {
            $pattern = $null
            if (-not $target.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
                throw "Element '$name' does not advertise Toggle."
            }
            $pattern.Toggle()
        }
        'set_value' {
            $pattern = $null
            if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
                throw "Element '$name' does not advertise SetValue."
            }
            if ($pattern.Current.IsReadOnly) { throw "Element '$name' is read-only." }
            $pattern.SetValue($text)
        }
        default { throw "Unsupported UI Automation action '$action'." }
    }
    [ordered]@{ ok = $true; action = $action; summary = "UI Automation $action on '$name'." } | ConvertTo-Json -Compress
} catch {
    [ordered]@{ ok = $false; summary = $_.Exception.Message } | ConvertTo-Json -Compress
}
