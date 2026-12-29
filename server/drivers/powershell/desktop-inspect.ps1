param(
    [Parameter(Mandatory = $false)]
    [string]$PayloadBase64
)

$ErrorActionPreference = 'Stop'
# Node reads stdout as UTF-8. OEM code pages can turn Unicode arrows into raw JSON control bytes.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

if ($env:OMNIDESK_PAYLOAD_JSON) {
    $jsonText = $env:OMNIDESK_PAYLOAD_JSON
} elseif ($PayloadBase64) {
    $jsonText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($PayloadBase64))
} else {
    $jsonText = '{}'
}
$payload = $jsonText | ConvertFrom-Json

Add-Type @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class OmniDeskWin32Inspect {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("shcore.dll")]
    public static extern int SetProcessDpiAwareness(int awareness);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    public static void EnablePerMonitorDpi() {
        try {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch { }
        try {
            if (SetProcessDpiAwareness(2) == 0) return;
        } catch { }
        try { SetProcessDPIAware(); } catch { }
    }

    public class TopWindowEntry {
        public IntPtr Handle;
        public string Title;
        public string ClassName;
        public string ProcessName;
        public int Pid;
        public bool Minimized;
    }

    public static List<TopWindowEntry> ListTopWindows() {
        var list = new List<TopWindowEntry>();
        var procCache = new Dictionary<int, string>();
        EnumWindows(delegate (IntPtr hWnd, IntPtr lParam) {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (string.IsNullOrWhiteSpace(title)) return true;
            if (title == "OmniDesk Capsule" || title == "OmniDesk Edge Glow" || title == "Program Manager" || title == "Windows Input Experience") return true;
            if (title.IndexOf("GeForce Overlay", StringComparison.OrdinalIgnoreCase) >= 0
                || title.IndexOf("NVIDIA Overlay", StringComparison.OrdinalIgnoreCase) >= 0
                || title.IndexOf("NVIDIA Share", StringComparison.OrdinalIgnoreCase) >= 0
                || title.IndexOf("Xbox Game Bar", StringComparison.OrdinalIgnoreCase) >= 0) return true;

            var clsBuf = new StringBuilder(256);
            GetClassName(hWnd, clsBuf, clsBuf.Capacity);
            string clsName = clsBuf.ToString();
            if (string.Equals(clsName, "CEF-OSC-WIDGET", StringComparison.OrdinalIgnoreCase)) return true;

            uint pidUint = 0;
            GetWindowThreadProcessId(hWnd, out pidUint);
            int pid = (int)pidUint;
            string procName;
            if (!procCache.TryGetValue(pid, out procName)) {
                try {
                    procName = Process.GetProcessById(pid).ProcessName;
                } catch {
                    procName = "";
                }
                procCache[pid] = procName;
            }
            if (string.Equals(procName, "NVIDIA Share", StringComparison.OrdinalIgnoreCase)
                || string.Equals(procName, "NVIDIA Overlay", StringComparison.OrdinalIgnoreCase)
                || string.Equals(procName, "GameBar", StringComparison.OrdinalIgnoreCase)
                || string.Equals(procName, "TextInputHost", StringComparison.OrdinalIgnoreCase)
                || string.Equals(procName, "RTSS", StringComparison.OrdinalIgnoreCase)) return true;
            list.Add(new TopWindowEntry {
                Handle = hWnd,
                Title = title,
                ClassName = clsName,
                ProcessName = procName,
                Pid = pid,
                Minimized = IsIconic(hWnd)
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
"@

[OmniDeskWin32Inspect]::EnablePerMonitorDpi()

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Test-IsOwnOmniDeskWindow {
    param([string]$Title, [string]$ProcessName)
    if ($Title -eq 'OmniDesk Capsule' -or $Title -eq 'OmniDesk Edge Glow') { return $true }
    if ($Title -match '^OmniDesk MCP\s*[-—]\s*Windows Computer Use') { return $true }
    if ($ProcessName -ieq 'OmniDesk MCP' -and $Title -notmatch '(Google Chrome|Microsoft Edge|Mozilla Firefox)') { return $true }
    return $false
}

$fgHandle = [OmniDeskWin32Inspect]::GetForegroundWindow()
$fgTitleBuf = New-Object System.Text.StringBuilder 512
[void][OmniDeskWin32Inspect]::GetWindowText($fgHandle, $fgTitleBuf, $fgTitleBuf.Capacity)
$activeTitle = $fgTitleBuf.ToString()

$topWindows = [OmniDeskWin32Inspect]::ListTopWindows()
$windows = @()
foreach ($w in $topWindows) {
    $windows += [ordered]@{
        title       = $w.Title
        processName = $w.ProcessName
        pid         = $w.Pid
        handle      = ('0x{0:X}' -f $w.Handle.ToInt64())
        className   = $w.ClassName
        focused     = ($w.Handle -eq $fgHandle)
    }
}

function Get-UiAutomationActions {
    param($Element)
    $actions = @()
    try {
        $pattern = $null
        if ($Element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $actions += 'invoke' }
    } catch {}
    try {
        $pattern = $null
        if ($Element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $actions += 'toggle' }
    } catch {}
    try {
        $pattern = $null
        if ($Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
            if (-not $pattern.Current.IsReadOnly) { $actions += 'set_value' }
        }
    } catch {}
    return $actions
}

function Get-TaskbarInspectData {
    $buttons = @()
    $apps = @()
    $seenApps = @{}
    try {
        $trayHwnd = [OmniDeskWin32Inspect]::FindWindow('Shell_TrayWnd', $null)
        if ($trayHwnd -eq [IntPtr]::Zero) {
            return @{ buttons = @(); apps = @() }
        }
        $trayEl = [System.Windows.Automation.AutomationElement]::FromHandle($trayHwnd)
        if (-not $trayEl) {
            return @{ buttons = @(); apps = @() }
        }
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $btnCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Button
        )
        $found = $trayEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
        $maxBtns = 36
        for ($i = 0; $i -lt $found.Count -and $buttons.Count -lt $maxBtns; $i++) {
            if ($sw.ElapsedMilliseconds -gt 600) { break }
            $el = $found.Item($i)
            $name = [string]$el.Current.Name
            if ([string]::IsNullOrWhiteSpace($name)) { continue }
            if ($name -match 'OmniDesk') { continue }
            $rect = $el.Current.BoundingRectangle
            if ($rect.Width -le 0 -or $rect.Height -le 0) { continue }
            if ([double]::IsInfinity($rect.X) -or [double]::IsInfinity($rect.Y)) { continue }

            $buttons += [ordered]@{
                name        = $name
                controlType = 'Button'
                frameworkId = 'Taskbar'
                className   = 'TaskbarButton'
                isPassword  = $false
                value       = $null
                bounds      = [ordered]@{
                    x      = [int]$rect.X
                    y      = [int]$rect.Y
                    width  = [int]$rect.Width
                    height = [int]$rect.Height
                }
                enabled     = [bool]$el.Current.IsEnabled
                focused     = $false
                actions     = @()
            }

            $autoId = [string]$el.Current.AutomationId
            $isNonApp = ($autoId -in @('SystemTrayIcon', 'WidgetsButton', 'StartButton', 'SearchButton', 'TaskViewButton'))
            if (-not $isNonApp -and ($autoId -like 'Appid:*' -or $name -match '(pinned|running window)$')) {
                $cleanName = ($name -replace '\s+pinned$', '').Trim()
                $isRunning = ($cleanName -match 'running window')
                $baseName = ($cleanName -replace '\s*[-–—]\s*\d+\s+running\s+windows?.*$', '').Trim()
                if (-not [string]::IsNullOrWhiteSpace($baseName)) {
                    $key = $baseName.ToLowerInvariant()
                    if (-not $seenApps.ContainsKey($key)) {
                        $seenApps[$key] = $true
                        $apps += $(if ($isRunning) { "$baseName (running)" } else { $baseName })
                    }
                }
            }
        }
    } catch {}
    return @{ buttons = $buttons; apps = $apps }
}

$taskbarApps = @()
$uiTree = @()
if ($payload.include_ui_tree -ne $false) {
    $targetHandle = $fgHandle
    $fgEntry = $topWindows | Where-Object { $_.Handle -eq $fgHandle } | Select-Object -First 1
    $fgProcName = if ($fgEntry) { $fgEntry.ProcessName } else { '' }

    if ($payload.window_title) {
        $needle = [string]$payload.window_title
        $matched = $topWindows | Where-Object {
            $_.Title.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
            $_.ProcessName.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
        } | Select-Object -First 1
        if ($matched) {
            $targetHandle = $matched.Handle
            $activeTitle = $matched.Title
        }
    } elseif (Test-IsOwnOmniDeskWindow -Title $activeTitle -ProcessName $fgProcName) {
        # If OmniDesk Console itself is foreground, inspect the top-most non-OmniDesk window behind it
        $behind = $topWindows | Where-Object {
            (-not $_.Minimized) -and (-not (Test-IsOwnOmniDeskWindow -Title $_.Title -ProcessName $_.ProcessName))
        } | Select-Object -First 1
        if ($behind) {
            $targetHandle = $behind.Handle
        } else {
            $targetHandle = [IntPtr]::Zero
        }
    }

    try {
        $rootEl = if ($targetHandle -ne [IntPtr]::Zero) { [System.Windows.Automation.AutomationElement]::FromHandle($targetHandle) } else { $null }
        if ($rootEl) {
            $uiaWatch = [System.Diagnostics.Stopwatch]::StartNew()
            $condition = [System.Windows.Automation.Condition]::TrueCondition
            $descendants = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
            $maxNodes = 200
            $idx = 0
            for ($i = 0; $i -lt $descendants.Count -and $idx -lt $maxNodes; $i++) {
                if ($uiaWatch.ElapsedMilliseconds -gt 4000) { break }
                $el = $descendants.Item($i)
                $name = $el.Current.Name
                $ctrlType = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
                $rect = $el.Current.BoundingRectangle
                if ([string]::IsNullOrWhiteSpace($name) -or $rect.Width -le 0 -or $rect.Height -le 0) {
                    continue
                }
                if ([double]::IsInfinity($rect.X) -or [double]::IsInfinity($rect.Y)) {
                    continue
                }

                # Hard-coded password protection at the OS capture boundary
                $isPwd = [bool]$el.Current.IsPassword
                $val = $null
                if ($isPwd) {
                    $val = '[REDACTED_PASSWORD]'
                } else {
                    try {
                        $vp = $null
                        if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
                            $val = [string]$vp.Current.Value
                        }
                    } catch {}
                }

                $idx++
                $uiTree += [ordered]@{
                    ref         = ('el_{0:D2}' -f $idx)
                    name        = $name
                    controlType = $ctrlType
                    frameworkId = [string]$el.Current.FrameworkId
                    className   = [string]$el.Current.ClassName
                    isPassword  = $isPwd
                    value       = $val
                    bounds      = [ordered]@{
                        x      = [int]$rect.X
                        y      = [int]$rect.Y
                        width  = [int]$rect.Width
                        height = [int]$rect.Height
                    }
                    enabled     = [bool]$el.Current.IsEnabled
                    focused     = [bool]$el.Current.HasKeyboardFocus
                    actions     = @(Get-UiAutomationActions $el)
                }
            }
        }
    } catch {
        # Graceful fallback if UIAutomation denies access to elevated window
    }

    $taskbarData = Get-TaskbarInspectData
    $taskbarApps = @($taskbarData.apps)
    foreach ($tb in $taskbarData.buttons) {
        $idx++
        $uiTree += [ordered]@{
            ref         = ('el_{0:D2}' -f $idx)
            name        = $tb.name
            controlType = $tb.controlType
            frameworkId = $tb.frameworkId
            className   = $tb.className
            isPassword  = $false
            value       = $null
            bounds      = $tb.bounds
            enabled     = $tb.enabled
            focused     = $false
            actions     = @()
        }
    }
} else {
    $taskbarData = Get-TaskbarInspectData
    $taskbarApps = @($taskbarData.apps)
}

# Query full physical virtual desktop bounds (including the Windows taskbar & all monitors)
$vx = [OmniDeskWin32Inspect]::GetSystemMetrics(76) # SM_XVIRTUALSCREEN
$vy = [OmniDeskWin32Inspect]::GetSystemMetrics(77) # SM_YVIRTUALSCREEN
$vw = [OmniDeskWin32Inspect]::GetSystemMetrics(78) # SM_CXVIRTUALSCREEN
$vh = [OmniDeskWin32Inspect]::GetSystemMetrics(79) # SM_CYVIRTUALSCREEN

if ($vw -gt 0 -and $vh -gt 0) {
    $captureBounds = New-Object System.Drawing.Rectangle($vx, $vy, $vw, $vh)
} else {
    $virtualBounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $captureBounds = if ($virtualBounds.Width -gt 0 -and $virtualBounds.Height -gt 0) {
        $virtualBounds
    } else {
        [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    }
}
$screenshotDataUrl = $null
$screenshotSize = $null

if ($payload.include_screenshot -eq $true) {
    $bmp = New-Object System.Drawing.Bitmap $captureBounds.Width, $captureBounds.Height
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.CopyFromScreen($captureBounds.Location, [System.Drawing.Point]::Empty, $captureBounds.Size)

    $targetW = [Math]::Min(1280, $captureBounds.Width)
    $targetH = [Math]::Max(1, [int][Math]::Round($captureBounds.Height * ($targetW / [Math]::Max(1, $captureBounds.Width))))
    $scaled = New-Object System.Drawing.Bitmap $targetW, $targetH
    $sg = [System.Drawing.Graphics]::FromImage($scaled)
    $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sg.DrawImage($bmp, 0, 0, $targetW, $targetH)

    $ms = New-Object System.IO.MemoryStream
    if ($payload.image_format -eq 'png') {
        $scaled.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $b64 = [System.Convert]::ToBase64String($ms.ToArray())
        $screenshotDataUrl = "data:image/png;base64,$b64"
    } else {
        $jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
        $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 62L)
        $scaled.Save($ms, $jpegCodec, $encParams)
        $b64 = [System.Convert]::ToBase64String($ms.ToArray())
        $screenshotDataUrl = "data:image/jpeg;base64,$b64"
    }
    $screenshotSize = [ordered]@{
        width  = $targetW
        height = $targetH
    }

    $ms.Dispose()
    $sg.Dispose()
    $scaled.Dispose()
    $gfx.Dispose()
    $bmp.Dispose()
}

$result = [ordered]@{
    timestamp         = (Get-Date).ToUniversalTime().ToString('o')
    activeWindow      = $activeTitle
    windows           = $windows
    taskbarApps       = $taskbarApps
    uiTree            = $uiTree
    screenshotDataUrl = $screenshotDataUrl
    screenshotSize    = $screenshotSize
    resolution        = [ordered]@{
        width  = $captureBounds.Width
        height = $captureBounds.Height
    }
    virtualBounds     = [ordered]@{
        x      = $captureBounds.X
        y      = $captureBounds.Y
        width  = $captureBounds.Width
        height = $captureBounds.Height
    }
}

$result | ConvertTo-Json -Depth 6 -Compress
