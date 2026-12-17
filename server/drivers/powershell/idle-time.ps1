$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class OmniDeskIdleCheck {
    [StructLayout(LayoutKind.Sequential)]
    public struct LASTINPUTINFO {
        public uint cbSize;
        public uint dwTime;
    }

    [DllImport("user32.dll")]
    public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    public static uint GetIdleTimeMs() {
        LASTINPUTINFO info = new LASTINPUTINFO();
        info.cbSize = (uint)Marshal.SizeOf(info);
        if (!GetLastInputInfo(ref info)) {
            return 0;
        }
        uint tickCount = (uint)Environment.TickCount;
        return unchecked(tickCount - info.dwTime);
    }
}
"@

$idleMs = [OmniDeskIdleCheck]::GetIdleTimeMs()
[ordered]@{
    idleMs = [int]$idleMs
} | ConvertTo-Json -Compress
