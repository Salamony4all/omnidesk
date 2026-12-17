param(
    [Parameter(Mandatory = $false)]
    [string]$PayloadBase64
)

$ErrorActionPreference = 'Stop'

if ($env:OMNIDESK_PAYLOAD_JSON) {
    $jsonText = $env:OMNIDESK_PAYLOAD_JSON
} elseif ($PayloadBase64) {
    $jsonText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($PayloadBase64))
} else {
    $jsonText = '{}'
}
$payload = $jsonText | ConvertFrom-Json

Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class OmniDeskWin32Input {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public const uint MOUSEEVENTF_LEFTDOWN  = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP    = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP   = 0x0010;
    public const uint MOUSEEVENTF_WHEEL     = 0x0800;
}
"@

function Escape-SendKeys([string]$raw) {
    $escaped = $raw -replace '([+^%~(){}\[\]])', '{$1}'
    return $escaped
}

$action = [string]$payload.action
$x = if ($null -ne $payload.x) { [int]$payload.x } else { 0 }
$y = if ($null -ne $payload.y) { [int]$payload.y } else { 0 }

switch ($action) {
    'click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 40
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
        $summary = "Clicked at ($x, $y)"
    }
    'double_click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 40
        for ($i = 0; $i -lt 2; $i++) {
            [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
            [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 70
        }
        $summary = "Double-clicked at ($x, $y)"
    }
    'right_click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 40
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_RIGHTUP, 0, 0, 0, [UIntPtr]::Zero)
        $summary = "Right-clicked at ($x, $y)"
    }
    'drag' {
        $toX = if ($null -ne $payload.to_x) { [int]$payload.to_x } else { $x + 120 }
        $toY = if ($null -ne $payload.to_y) { [int]$payload.to_y } else { $y }
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 60
        [void][OmniDeskWin32Input]::SetCursorPos($toX, $toY)
        Start-Sleep -Milliseconds 60
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
        $summary = "Dragged from ($x, $y) to ($toX, $toY)"
    }
    'scroll' {
        $delta = if ($null -ne $payload.delta) { [int]$payload.delta } else { -360 }
        if ($x -gt 0 -or $y -gt 0) {
            [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        }
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_WHEEL, 0, 0, $delta, [UIntPtr]::Zero)
        $summary = "Scrolled delta $delta"
    }
    'type' {
        $text = [string]$payload.text
        $escaped = Escape-SendKeys $text
        [System.Windows.Forms.SendKeys]::SendWait($escaped)
        $summary = "Typed $($text.Length) characters"
    }
    'hotkey' {
        $keys = [string]$payload.keys
        $mapped = $keys -replace '(?i)ctrl\+', '^' -replace '(?i)alt\+', '%' -replace '(?i)shift\+', '+'
        [System.Windows.Forms.SendKeys]::SendWait($mapped)
        $summary = "Sent hotkey $keys"
    }
    'focus_window' {
        $title = [string]$payload.window_title
        $proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$title*" } | Select-Object -First 1
        if (-not $proc) { throw "Window matching '$title' not found." }
        [void][OmniDeskWin32Input]::ShowWindow($proc.MainWindowHandle, 9)
        [void][OmniDeskWin32Input]::SetForegroundWindow($proc.MainWindowHandle)
        $summary = "Focused window '$($proc.MainWindowTitle)'"
    }
    'minimize_window' {
        $title = [string]$payload.window_title
        $proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$title*" } | Select-Object -First 1
        if (-not $proc) { throw "Window matching '$title' not found." }
        [void][OmniDeskWin32Input]::ShowWindow($proc.MainWindowHandle, 6)
        $summary = "Minimized window '$($proc.MainWindowTitle)'"
    }
    'maximize_window' {
        $title = [string]$payload.window_title
        $proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$title*" } | Select-Object -First 1
        if (-not $proc) { throw "Window matching '$title' not found." }
        [void][OmniDeskWin32Input]::ShowWindow($proc.MainWindowHandle, 3)
        $summary = "Maximized window '$($proc.MainWindowTitle)'"
    }
    'launch_app' {
        $appTarget = [string]$payload.text
        if ([string]::IsNullOrWhiteSpace($appTarget)) {
            $appTarget = [string]$payload.window_title
        }
        Start-Process -FilePath $appTarget
        $summary = "Launched application '$appTarget'"
    }
    default {
        throw "Unsupported desktop action: $action"
    }
}

[ordered]@{
    ok      = $true
    action  = $action
    summary = $summary
} | ConvertTo-Json -Compress
