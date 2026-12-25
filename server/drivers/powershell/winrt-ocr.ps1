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

public static class OmniDeskOcrDpi {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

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

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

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
        public string ProcessName;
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
            uint pidUint = 0;
            GetWindowThreadProcessId(hWnd, out pidUint);
            int pid = (int)pidUint;
            string procName;
            if (!procCache.TryGetValue(pid, out procName)) {
                try { procName = Process.GetProcessById(pid).ProcessName; }
                catch { procName = ""; }
                procCache[pid] = procName;
            }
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

function Test-BitmapMostlyBlack {
    param($Bitmap)
    if (-not $Bitmap -or $Bitmap.Width -lt 1 -or $Bitmap.Height -lt 1) { return $true }
    $samples = 0
    $dark = 0
    $stepX = [Math]::Max(1, [int]($Bitmap.Width / 16))
    $stepY = [Math]::Max(1, [int]($Bitmap.Height / 16))
    for ($y = 0; $y -lt $Bitmap.Height; $y += $stepY) {
        for ($x = 0; $x -lt $Bitmap.Width; $x += $stepX) {
            $c = $Bitmap.GetPixel($x, $y)
            $samples++
            if (($c.R + $c.G + $c.B) -lt 24) { $dark++ }
        }
    }
    return ($samples -gt 0 -and ($dark / $samples) -gt 0.98)
}

$originX = $screenBounds.X
$originY = $screenBounds.Y
$bmp = $null
$gfx = $null
$needle = if ($payload -and $payload.window_title) { [string]$payload.window_title } else { '' }

if (-not [string]::IsNullOrWhiteSpace($needle)) {
    $target = [OmniDeskOcrDpi]::ListTopWindows() | Where-Object {
        $_.Title.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        $_.ProcessName.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    } | Select-Object -First 1
    if (-not $target -or $target.Minimized) {
        [ordered]@{ ok = $true; blocks = @() } | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
    $rect = New-Object 'OmniDeskOcrDpi+RECT'
    $width = 0
    $height = 0
    if ([OmniDeskOcrDpi]::GetWindowRect($target.Handle, [ref]$rect)) {
        $width = $rect.Right - $rect.Left
        $height = $rect.Bottom - $rect.Top
    }
    if ($width -lt 8 -or $height -lt 8) {
        [ordered]@{ ok = $true; blocks = @() } | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
    $bmp = New-Object System.Drawing.Bitmap $width, $height
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $printed = $false
    $hdc = $gfx.GetHdc()
    try {
        $printed = [OmniDeskOcrDpi]::PrintWindow($target.Handle, $hdc, 2)
    } finally {
        $gfx.ReleaseHdc($hdc)
    }
    $targetIsForeground = ($target.Handle -eq [OmniDeskOcrDpi]::GetForegroundWindow())
    if (((-not $printed) -or (Test-BitmapMostlyBlack $bmp)) -and $targetIsForeground) {
        $gfx.CopyFromScreen(
            (New-Object System.Drawing.Point($rect.Left, $rect.Top)),
            [System.Drawing.Point]::Empty,
            (New-Object System.Drawing.Size($width, $height))
        )
    } elseif (-not $printed) {
        $gfx.Dispose()
        $bmp.Dispose()
        [ordered]@{ ok = $true; blocks = @() } | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
    $originX = $rect.Left
    $originY = $rect.Top
} else {
    $bmp = New-Object System.Drawing.Bitmap $screenBounds.Width, $screenBounds.Height
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $gfx.CopyFromScreen($screenBounds.Location, [System.Drawing.Point]::Empty, $screenBounds.Size)
}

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
                x      = $minX + $originX
                y      = $minY + $originY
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
