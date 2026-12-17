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
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class OmniDeskWin32Inspect {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    public static void EnablePerMonitorDpi() {
        try {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch { }
        }
    }
}
"@

[OmniDeskWin32Inspect]::EnablePerMonitorDpi()

$fgHandle = [OmniDeskWin32Inspect]::GetForegroundWindow()
$fgTitleBuf = New-Object System.Text.StringBuilder 512
[void][OmniDeskWin32Inspect]::GetWindowText($fgHandle, $fgTitleBuf, $fgTitleBuf.Capacity)
$activeTitle = $fgTitleBuf.ToString()

$windows = @()
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | ForEach-Object {
    $clsBuf = New-Object System.Text.StringBuilder 256
    [void][OmniDeskWin32Inspect]::GetClassName($_.MainWindowHandle, $clsBuf, $clsBuf.Capacity)
    $windows += [ordered]@{
        title       = $_.MainWindowTitle
        processName = $_.ProcessName
        pid         = $_.Id
        handle      = ('0x{0:X}' -f $_.MainWindowHandle.ToInt64())
        className   = $clsBuf.ToString()
        focused     = ($_.MainWindowHandle -eq $fgHandle)
    }
}

$uiTree = @()
if ($payload.include_ui_tree -ne $false) {
    $targetHandle = $fgHandle
    if ($payload.window_title) {
        $escapedTitle = [System.Management.Automation.WildcardPattern]::Escape([string]$payload.window_title)
        $matched = Get-Process | Where-Object {
            $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$escapedTitle*"
        } | Select-Object -First 1
        if ($matched) {
            $targetHandle = $matched.MainWindowHandle
            $activeTitle = $matched.MainWindowTitle
        }
    }

    $skipOwnWindow = (-not $payload.window_title) -and ($activeTitle -like '*OmniDesk*')
    try {
        $rootEl = if (-not $skipOwnWindow) { [System.Windows.Automation.AutomationElement]::FromHandle($targetHandle) } else { $null }
        if ($rootEl) {
            $uiaWatch = [System.Diagnostics.Stopwatch]::StartNew()
            $condition = [System.Windows.Automation.Condition]::TrueCondition
            $descendants = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
            $maxNodes = 65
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
                }
            }
        }
    } catch {
        # Graceful fallback if UIAutomation denies access to elevated window
    }
}

$virtualBounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$captureBounds = if ($virtualBounds.Width -gt 0 -and $virtualBounds.Height -gt 0) {
    $virtualBounds
} else {
    [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
}
$screenshotDataUrl = $null

if ($payload.include_screenshot -eq $true) {
    $bmp = New-Object System.Drawing.Bitmap $captureBounds.Width, $captureBounds.Height
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.CopyFromScreen($captureBounds.Location, [System.Drawing.Point]::Empty, $captureBounds.Size)

    $targetW = [Math]::Min(1280, $captureBounds.Width)
    $targetH = [Math]::Max(1, [int]($captureBounds.Height * ($targetW / [Math]::Max(1, $captureBounds.Width))))
    $scaled = New-Object System.Drawing.Bitmap $targetW, $targetH
    $sg = [System.Drawing.Graphics]::FromImage($scaled)
    $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $sg.DrawImage($bmp, 0, 0, $targetW, $targetH)

    $ms = New-Object System.IO.MemoryStream
    $jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 62L)
    $scaled.Save($ms, $jpegCodec, $encParams)

    $b64 = [System.Convert]::ToBase64String($ms.ToArray())
    $screenshotDataUrl = "data:image/jpeg;base64,$b64"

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
    uiTree            = $uiTree
    screenshotDataUrl = $screenshotDataUrl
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
