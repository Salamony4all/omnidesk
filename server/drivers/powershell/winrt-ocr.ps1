param(
    [Parameter(Mandatory = $false)]
    [string]$PayloadBase64
)

$ErrorActionPreference = 'Stop'
# Node reads stdout as UTF-8. OEM code pages can turn Unicode arrows into raw JSON control bytes.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class OmniDeskOcrDpi {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("shcore.dll")]
    public static extern int SetProcessDpiAwareness(int awareness);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    public static void EnablePerMonitorDpi() {
        try {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch { }
        try {
            if (SetProcessDpiAwareness(2) == 0) return;
        } catch { }
        try { SetProcessDPIAware(); } catch { }
    }
}
"@

[OmniDeskOcrDpi]::EnablePerMonitorDpi()

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime

# Load WinRT OCR types without any native C++ npm dependencies
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType = WindowsRuntime]

function Await-WinRtTask($WinRtTask, $ResultType) {
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

$vx = [OmniDeskOcrDpi]::GetSystemMetrics(76)
$vy = [OmniDeskOcrDpi]::GetSystemMetrics(77)
$vw = [OmniDeskOcrDpi]::GetSystemMetrics(78)
$vh = [OmniDeskOcrDpi]::GetSystemMetrics(79)
if ($vw -gt 0 -and $vh -gt 0) {
    $screenBounds = New-Object System.Drawing.Rectangle($vx, $vy, $vw, $vh)
} else {
    $virtualBounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $screenBounds = if ($virtualBounds.Width -gt 0 -and $virtualBounds.Height -gt 0) {
        $virtualBounds
    } else {
        [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    }
}

$bmp = New-Object System.Drawing.Bitmap $screenBounds.Width, $screenBounds.Height
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$gfx.CopyFromScreen($screenBounds.Location, [System.Drawing.Point]::Empty, $screenBounds.Size)

$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$bytes = $ms.ToArray()

$ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$writer = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
$writer.WriteBytes($bytes)
[void](Await-WinRtTask ($writer.StoreAsync()) ([UInt32]))
[void](Await-WinRtTask ($writer.FlushAsync()) ([Boolean]))
[void]$writer.DetachStream()
$writer.Dispose()
$ras.Seek(0)

$decoder = Await-WinRtTask ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
$softwareBitmap = Await-WinRtTask ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
}

$ocrResult = Await-WinRtTask ($engine.RecognizeAsync($softwareBitmap)) ([Windows.Media.Ocr.OcrResult])

$blocks = @()
foreach ($line in $ocrResult.Lines) {
    $minX = [int]::MaxValue; $minY = [int]::MaxValue; $maxX = 0; $maxY = 0
    foreach ($word in $line.Words) {
        $r = $word.BoundingRect
        if ($r.X -lt $minX) { $minX = [int]$r.X }
        if ($r.Y -lt $minY) { $minY = [int]$r.Y }
        if (($r.X + $r.Width) -gt $maxX) { $maxX = [int]($r.X + $r.Width) }
        if (($r.Y + $r.Height) -gt $maxY) { $maxY = [int]($r.Y + $r.Height) }
    }
    if ($maxX -gt $minX -and $maxY -gt $minY) {
        $blocks += [ordered]@{
            text   = $line.Text
            bounds = [ordered]@{
                x      = $minX + $screenBounds.X
                y      = $minY + $screenBounds.Y
                width  = ($maxX - $minX)
                height = ($maxY - $minY)
            }
        }
    }
}

$ms.Dispose()
$gfx.Dispose()
$bmp.Dispose()

[ordered]@{
    ok     = $true
    blocks = $blocks
} | ConvertTo-Json -Depth 5 -Compress
