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

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class OmniDeskWin32Input {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    public static extern short VkKeyScanW(char ch);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HARDWAREINPUT {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    public const uint INPUT_KEYBOARD        = 1;
    public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    public const uint KEYEVENTF_KEYUP       = 0x0002;
    public const uint KEYEVENTF_UNICODE     = 0x0004;

    public const uint MOUSEEVENTF_LEFTDOWN   = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP     = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN  = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP    = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP   = 0x0040;
    public const uint MOUSEEVENTF_WHEEL      = 0x0800;
    public const uint MOUSEEVENTF_HWHEEL     = 0x01000;

    public static void EnablePerMonitorDpi() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch { }
        }
    }

    public static string GetActiveWindowTitle() {
        IntPtr hWnd = GetForegroundWindow();
        if (hWnd == IntPtr.Zero) return "";
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public class WindowMatch {
        public IntPtr Handle;
        public string Title;
        public string ProcessName;
        public bool Minimized;
    }

    private static string ResolveProcessAlias(string query) {
        string q = query.Trim().ToLowerInvariant();
        if (q == "google chrome" || q == "chrome") return "chrome";
        if (q == "microsoft edge" || q == "edge") return "msedge";
        if (q == "firefox" || q == "mozilla firefox") return "firefox";
        if (q == "brave" || q == "brave browser") return "brave";
        if (q == "claude" || q == "claude desktop") return "claude";
        if (q == "chatgpt" || q == "chatgpt desktop") return "chatgpt";
        if (q == "antigravity") return "antigravity";
        if (q == "vs code" || q == "vscode" || q == "visual studio code") return "code";
        if (q == "terminal" || q == "windows terminal") return "windowsterminal";
        if (q == "file explorer" || q == "explorer") return "explorer";
        if (q == "notepad") return "notepad";
        if (q == "calculator" || q == "calc") return "calculatorapp";
        return "";
    }

    public static List<WindowMatch> ListVisibleWindows() {
        var list = new List<WindowMatch>();
        var procCache = new Dictionary<int, string>();
        EnumWindows(delegate (IntPtr hWnd, IntPtr lParam) {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;
            StringBuilder sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (string.IsNullOrWhiteSpace(title)) return true;
            if (title == "OmniDesk Capsule" || title == "OmniDesk Edge Glow" || title == "Program Manager") return true;

            uint pidUint = 0;
            GetWindowThreadProcessId(hWnd, out pidUint);
            int pid = (int)pidUint;
            string procName;
            if (!procCache.TryGetValue(pid, out procName)) {
                try { procName = Process.GetProcessById(pid).ProcessName; } catch { procName = ""; }
                procCache[pid] = procName;
            }
            list.Add(new WindowMatch {
                Handle = hWnd,
                Title = title,
                ProcessName = procName,
                Minimized = IsIconic(hWnd)
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static WindowMatch FindWindowByTitle(string query) {
        if (string.IsNullOrWhiteSpace(query)) return null;
        string needle = query.Trim();
        string lowerNeedle = needle.ToLowerInvariant();
        string aliasProc = ResolveProcessAlias(needle);
        bool wantsOmniDeskConsole = lowerNeedle.Contains("omnidesk") && (lowerNeedle.Contains("console") || lowerNeedle.Contains("control") || lowerNeedle == "omnidesk" || lowerNeedle == "omnidesk mcp");
        string[] tokens = lowerNeedle.Split(new char[] { ' ', '-', '|', '_' }, StringSplitOptions.RemoveEmptyEntries);

        var windows = ListVisibleWindows();
        WindowMatch best = null;
        int bestScore = int.MaxValue;

        foreach (var w in windows) {
            bool isOwnConsole = w.Title.IndexOf("OmniDesk MCP", StringComparison.OrdinalIgnoreCase) >= 0 &&
                w.Title.IndexOf("Windows Computer Use", StringComparison.OrdinalIgnoreCase) >= 0;
            if (isOwnConsole && !wantsOmniDeskConsole) continue;

            int score = int.MaxValue;
            int titleIdx = w.Title.IndexOf(needle, StringComparison.OrdinalIgnoreCase);
            if (titleIdx >= 0) {
                score = (string.Equals(w.Title, needle, StringComparison.OrdinalIgnoreCase) ? 0 : 1000) + titleIdx * 10 + w.Title.Length;
            } else if (!string.IsNullOrEmpty(aliasProc) && string.Equals(w.ProcessName, aliasProc, StringComparison.OrdinalIgnoreCase)) {
                score = 2500 + w.Title.Length;
            } else if (!string.IsNullOrEmpty(w.ProcessName) &&
                (string.Equals(w.ProcessName, needle, StringComparison.OrdinalIgnoreCase) ||
                 w.ProcessName.IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0)) {
                score = 3000 + w.Title.Length;
            } else if (tokens.Length >= 2) {
                bool allMatched = true;
                string haystack = (w.Title + " " + w.ProcessName).ToLowerInvariant();
                foreach (string tok in tokens) {
                    if (tok.Length < 2) continue;
                    if (!haystack.Contains(tok)) { allMatched = false; break; }
                }
                if (allMatched) {
                    score = 3500 + w.Title.Length;
                }
            }

            if (score < bestScore) {
                if (w.Minimized) score += 200; // Prefer non-minimized window when tied
                if (score < bestScore) {
                    bestScore = score;
                    best = w;
                }
            }
        }

        return best;
    }

    public static bool ActivateWindowReliably(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero || !IsWindowVisible(hWnd)) return false;
        // The helper starts with windowsHide. Calling SW_SHOW from that process
        // can apply its hidden startup state to an already visible target.
        if (IsIconic(hWnd)) {
            ShowWindow(hWnd, 9); // SW_RESTORE
        }
        if (IsIconic(hWnd) || !IsWindowVisible(hWnd)) return false;
        if (GetForegroundWindow() == hWnd) return true;
        SetForegroundWindow(hWnd);
        if (GetForegroundWindow() == hWnd) return true;

        IntPtr fg = GetForegroundWindow();
        uint unusedPid;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out unusedPid) : 0;
        uint curThread = GetCurrentThreadId();
        bool attached = false;

        try {
            if (fgThread != 0 && fgThread != curThread) {
                attached = AttachThreadInput(curThread, fgThread, true);
            }
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
        } finally {
            if (attached) {
                AttachThreadInput(curThread, fgThread, false);
            }
        }

        for (int i = 0; i < 10 && GetForegroundWindow() != hWnd; i++)
            System.Threading.Thread.Sleep(20);
        return GetForegroundWindow() == hWnd && IsWindowVisible(hWnd) && !IsIconic(hWnd);
    }

    private static bool IsExtendedKey(ushort vk) {
        switch (vk) {
            case 0x21: // PageUp
            case 0x22: // PageDown
            case 0x23: // End
            case 0x24: // Home
            case 0x25: // Left
            case 0x26: // Up
            case 0x27: // Right
            case 0x28: // Down
            case 0x2C: // PrintScreen
            case 0x2D: // Insert
            case 0x2E: // Delete
            case 0x5B: // LWin
            case 0x5C: // RWin
            case 0x5D: // Apps
            case 0xAD: // VolumeMute
            case 0xAE: // VolumeDown
            case 0xAF: // VolumeUp
            case 0xB0: // MediaNextTrack
            case 0xB1: // MediaPreviousTrack
            case 0xB2: // MediaStop
            case 0xB3: // MediaPlayPause
                return true;
            default:
                return false;
        }
    }

    private static ushort ResolveVirtualKey(string token) {
        string k = token.Trim().ToLowerInvariant();
        switch (k) {
            case "ctrl": case "control": case "lctrl": return 0x11;
            case "alt": case "menu": case "option": return 0x12;
            case "shift": case "lshift": return 0x10;
            case "win": case "lwin": case "meta": case "super": case "command": return 0x5B;
            case "rwin": return 0x5C;
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "esc": case "escape": return 0x1B;
            case "backspace": case "bs": return 0x08;
            case "del": case "delete": return 0x2E;
            case "space": case "spacebar": return 0x20;
            case "left": case "arrowleft": return 0x25;
            case "up": case "arrowup": return 0x26;
            case "right": case "arrowright": return 0x27;
            case "down": case "arrowdown": return 0x28;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": case "pgup": return 0x21;
            case "pagedown": case "pgdn": return 0x22;
            case "insert": case "ins": return 0x2D;
            case "printscreen": case "prtsc": return 0x2C;
            case "capslock": return 0x14;
            case "volumemute": case "volume_mute": case "audiomute": case "mute": return 0xAD;
            case "volumedown": case "volume_down": case "audiovolumedown": case "vol_down": return 0xAE;
            case "volumeup": case "volume_up": case "audiovolumeup": case "vol_up": return 0xAF;
            case "medianexttrack": case "media_next": case "medianext": case "audionext": case "nexttrack": return 0xB0;
            case "mediaprevioustrack": case "mediaprevtrack": case "media_previous": case "media_prev": case "mediaprevious": case "audioprev": case "prevtrack": return 0xB1;
            case "mediastop": case "media_stop": case "audiostop": return 0xB2;
            case "mediaplaypause": case "media_play_pause": case "media_play": case "media_pause": case "audioplay": case "audiopause": case "playpause": return 0xB3;
            case "plus": case "add": case "equal": case "equals": case "+": case "=": return 0xBB;
            case "minus": case "subtract": case "dash": case "-": return 0xBD;
            case "comma": case ",": return 0xBC;
            case "period": case "dot": case ".": return 0xBE;
            case "slash": case "/": return 0xBF;
            case "semicolon": case ";": return 0xBA;
            case "backquote": case "grave": case "`": return 0xC0;
            case "bracketleft": case "[": return 0xDB;
            case "backslash": case "\\": return 0xDC;
            case "bracketright": case "]": return 0xDD;
            case "quote": case "apostrophe": case "'": return 0xDE;
            case "f1": return 0x70; case "f2": return 0x71; case "f3": return 0x72; case "f4": return 0x73;
            case "f5": return 0x74; case "f6": return 0x75; case "f7": return 0x76; case "f8": return 0x77;
            case "f9": return 0x78; case "f10": return 0x79; case "f11": return 0x7A; case "f12": return 0x7B;
            case "f13": return 0x7C; case "f14": return 0x7D; case "f15": return 0x7E; case "f16": return 0x7F;
            case "f17": return 0x80; case "f18": return 0x81; case "f19": return 0x82; case "f20": return 0x83;
            case "f21": return 0x84; case "f22": return 0x85; case "f23": return 0x86; case "f24": return 0x87;
            default:
                if (k.Length == 1) {
                    char ch = k[0];
                    if (ch >= 'a' && ch <= 'z') return (ushort)char.ToUpperInvariant(ch);
                    if (ch >= '0' && ch <= '9') return (ushort)ch;
                    short vk = VkKeyScanW(token[0]);
                    if (vk != -1) return (ushort)(vk & 0xFF);
                }
                return 0;
        }
    }

    private static List<string> ParseHotkeyTokens(string keys) {
        List<string> tokens = new List<string>();
        string trimmed = keys.Trim();
        if (trimmed == "+") {
            tokens.Add("+");
            return tokens;
        }
        StringBuilder current = new StringBuilder();
        for (int i = 0; i < trimmed.Length; i++) {
            char ch = trimmed[i];
            if (ch == '+') {
                if (current.Length > 0) {
                    tokens.Add(current.ToString().Trim());
                    current.Clear();
                } else {
                    // Handles trailing '+' or '++' such as "Ctrl++" or "Ctrl+Shift++"
                    tokens.Add("+");
                }
            } else {
                current.Append(ch);
            }
        }
        if (current.Length > 0) {
            tokens.Add(current.ToString().Trim());
        }
        return tokens;
    }

    public static void SendHotkeyChord(string keys) {
        if (string.IsNullOrWhiteSpace(keys)) return;
        List<string> parts = ParseHotkeyTokens(keys);
        List<ushort> vks = new List<ushort>();
        foreach (string p in parts) {
            ushort vk = ResolveVirtualKey(p);
            if (vk != 0) vks.Add(vk);
        }
        if (vks.Count == 0) {
            throw new ArgumentException("Could not resolve any virtual keys from hotkey: " + keys);
        }
        List<INPUT> inputs = new List<INPUT>();
        for (int i = 0; i < vks.Count; i++) {
            uint flags = IsExtendedKey(vks[i]) ? KEYEVENTF_EXTENDEDKEY : 0;
            inputs.Add(new INPUT {
                type = INPUT_KEYBOARD,
                u = new INPUTUNION { ki = new KEYBDINPUT { wVk = vks[i], wScan = 0, dwFlags = flags } }
            });
        }
        for (int i = vks.Count - 1; i >= 0; i--) {
            uint flags = KEYEVENTF_KEYUP | (IsExtendedKey(vks[i]) ? KEYEVENTF_EXTENDEDKEY : 0);
            inputs.Add(new INPUT {
                type = INPUT_KEYBOARD,
                u = new INPUTUNION { ki = new KEYBDINPUT { wVk = vks[i], wScan = 0, dwFlags = flags } }
            });
        }
        SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendUnicodeText(string text) {
        if (string.IsNullOrEmpty(text)) return;
        List<INPUT> inputs = new List<INPUT>();
        for (int i = 0; i < text.Length; i++) {
            char ch = text[i];
            if (ch == '\r') continue;
            if (ch == '\n') {
                inputs.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x0D } } });
                inputs.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = KEYEVENTF_KEYUP } } });
                continue;
            }
            if (ch == '\t') {
                inputs.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x09 } } });
                inputs.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x09, dwFlags = KEYEVENTF_KEYUP } } });
                continue;
            }
            inputs.Add(new INPUT {
                type = INPUT_KEYBOARD,
                u = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = KEYEVENTF_UNICODE } }
            });
            inputs.Add(new INPUT {
                type = INPUT_KEYBOARD,
                u = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0, wScan = (ushort)ch, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP } }
            });
        }
        if (inputs.Count > 0) {
            SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        }
    }

    public static void ReleaseAllModifiers() {
        ushort[] vks = new ushort[] {
            0x11, 0xA2, 0xA3, // Ctrl, LCtrl, RCtrl
            0x10, 0xA0, 0xA1, // Shift, LShift, RShift
            0x12, 0xA4, 0xA5, // Alt, LAlt, RAlt
            0x5B, 0x5C        // LWin, RWin
        };
        List<INPUT> inputs = new List<INPUT>();
        foreach (ushort vk in vks) {
            uint flags = KEYEVENTF_KEYUP | (IsExtendedKey(vk) ? KEYEVENTF_EXTENDEDKEY : 0);
            inputs.Add(new INPUT {
                type = INPUT_KEYBOARD,
                u = new INPUTUNION { ki = new KEYBDINPUT { wVk = vk, wScan = 0, dwFlags = flags } }
            });
        }
        SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
    }
}
"@

[OmniDeskWin32Input]::EnablePerMonitorDpi()

$action = [string]$payload.action
$x = if ($null -ne $payload.x) { [int]$payload.x } else { 0 }
$y = if ($null -ne $payload.y) { [int]$payload.y } else { 0 }
$restoreCursor = ($payload.restore_cursor -eq $true)
$savedPoint = New-Object OmniDeskWin32Input+POINT
$hasSavedCursor = $false
if ($restoreCursor) {
    $hasSavedCursor = [OmniDeskWin32Input]::GetCursorPos([ref]$savedPoint)
}
$extraData = $null

function Restore-UserCursorIfNeeded {
    if ($restoreCursor -and $hasSavedCursor) {
        Start-Sleep -Milliseconds 12
        [void][OmniDeskWin32Input]::SetCursorPos($savedPoint.X, $savedPoint.Y)
    }
}

function Get-DesktopShortcutDirs {
    $dirs = @()
    $userDesktop = [Environment]::GetFolderPath('Desktop')
    if ($userDesktop -and (Test-Path -LiteralPath $userDesktop)) { $dirs += $userDesktop }
    $commonDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    if ($commonDesktop -and (Test-Path -LiteralPath $commonDesktop) -and ($dirs -notcontains $commonDesktop)) { $dirs += $commonDesktop }
    if ($env:OneDrive) {
        $odDesktop = Join-Path $env:OneDrive 'Desktop'
        if ((Test-Path -LiteralPath $odDesktop) -and ($dirs -notcontains $odDesktop)) { $dirs += $odDesktop }
    }
    return $dirs
}

function Get-InstalledDesktopApps {
    param([string]$Query = '')
    $cleanQuery = ([string]$Query).Trim()
    $priority = @{ 'taskbar' = 1; 'running' = 2; 'desktop' = 3; 'installed' = 4 }
    $byKey = @{}

    $addApp = {
        param([string]$Name, [string]$Source, [string]$IdOrPath)
        $n = ([string]$Name).Trim()
        if ([string]::IsNullOrWhiteSpace($n)) { return }
        if ($n -match 'OmniDesk') { return }
        $key = $n.ToLowerInvariant()
        if (-not $byKey.ContainsKey($key) -or $priority[$Source] -lt $priority[$byKey[$key].source]) {
            $byKey[$key] = [ordered]@{
                name     = $n
                source   = $Source
                idOrPath = [string]$IdOrPath
            }
        }
    }

    # 1. Live Taskbar buttons via Shell_TrayWnd UIA
    try {
        $trayHwnd = [OmniDeskWin32Input]::FindWindow('Shell_TrayWnd', $null)
        if ($trayHwnd -ne [IntPtr]::Zero) {
            $trayEl = [System.Windows.Automation.AutomationElement]::FromHandle($trayHwnd)
            if ($trayEl) {
                $sw = [System.Diagnostics.Stopwatch]::StartNew()
                $btnCond = New-Object System.Windows.Automation.PropertyCondition(
                    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                    [System.Windows.Automation.ControlType]::Button
                )
                $btns = $trayEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
                for ($i = 0; $i -lt $btns.Count; $i++) {
                    if ($sw.ElapsedMilliseconds -gt 600) { break }
                    $el = $btns.Item($i)
                    $autoId = [string]$el.Current.AutomationId
                    if ($autoId -notlike 'Appid:*') { continue }
                    $appId = ($autoId -replace '^Appid:\s*', '').Trim()
                    $rawName = ([string]$el.Current.Name -replace '\s+pinned$', '').Trim()
                    $baseName = ($rawName -replace '\s*[-–—]\s*\d+\s+running\s+windows?.*$', '').Trim()
                    if ($baseName) { & $addApp $baseName 'taskbar' $appId }
                }
            }
        }
    } catch {}

    # 1b. Taskbar pinned .lnk shortcuts
    $taskbarDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
    if ($taskbarDir -and (Test-Path -LiteralPath $taskbarDir)) {
        try {
            Get-ChildItem -LiteralPath $taskbarDir -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
                & $addApp $_.BaseName 'taskbar' $_.FullName
            }
        } catch {}
    }

    # 2. Running top-level windows
    try {
        [OmniDeskWin32Input]::ListVisibleWindows() | ForEach-Object {
            $label = if ($_.ProcessName) { $_.ProcessName } else { $_.Title }
            if ($label) { & $addApp $label 'running' $_.Title }
        }
    } catch {}

    # 3. Desktop shortcuts (.lnk and .url)
    foreach ($dDir in (Get-DesktopShortcutDirs)) {
        try {
            Get-ChildItem -LiteralPath $dDir -ErrorAction SilentlyContinue | Where-Object {
                $_.Extension -in @('.lnk', '.url')
            } | ForEach-Object {
                & $addApp $_.BaseName 'desktop' $_.FullName
            }
        } catch {}
    }

    # 4. Get-StartApps + Start Menu .lnk + LOCALAPPDATA\Programs
    try {
        $startApps = Get-StartApps -ErrorAction SilentlyContinue
        if ($startApps) {
            foreach ($sa in $startApps) {
                if ($sa.Name) { & $addApp $sa.Name 'installed' ([string]$sa.AppID) }
            }
        }
    } catch {}

    $smDirs = @(
        "$env:APPDATA\Microsoft\Windows\Start Menu\Programs",
        "$env:ProgramData\Microsoft\Windows\Start Menu\Programs"
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
    foreach ($dir in $smDirs) {
        try {
            Get-ChildItem -Path $dir -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
                & $addApp $_.BaseName 'installed' $_.FullName
            }
        } catch {}
    }

    $localProgs = Join-Path $env:LOCALAPPDATA 'Programs'
    if ($localProgs -and (Test-Path -LiteralPath $localProgs)) {
        try {
            Get-ChildItem -LiteralPath $localProgs -Directory -ErrorAction SilentlyContinue | ForEach-Object {
                & $addApp $_.Name 'installed' $_.FullName
            }
        } catch {}
    }

    $all = @($byKey.Values)
    if ($cleanQuery) {
        $tokens = @($cleanQuery.ToLowerInvariant() -split '\s+' | Where-Object { $_ })
        $all = @($all | Where-Object {
            $hay = ("$($_.name) $($_.idOrPath)").ToLowerInvariant()
            if ($hay.Contains($cleanQuery.ToLowerInvariant())) { return $true }
            $matchedAll = $true
            foreach ($t in $tokens) {
                if (-not $hay.Contains($t)) { $matchedAll = $false; break }
            }
            return $matchedAll
        })
    }

    return @($all | Sort-Object @{ Expression = { $priority[$_.source] } }, @{ Expression = { $_.name.ToLowerInvariant() } } | Select-Object -First 80)
}

function Resolve-AndLaunchNativeApp {
    param([string]$AppTarget)
    $clean = $AppTarget.Trim()
    if ([string]::IsNullOrWhiteSpace($clean)) {
        return @{ ok = $false; summary = 'Application target is empty.' }
    }

    # 1. Existing file path or URI
    if ($clean -match '^[a-zA-Z][a-zA-Z0-9+\-.]*://') {
        Start-Process -FilePath $clean
        return @{ ok = $true; summary = "Opened URI '$clean'" }
    }
    if (Test-Path -LiteralPath $clean) {
        Start-Process -FilePath $clean
        return @{ ok = $true; summary = "Launched '$clean'" }
    }

    # 2. Quoted executable with arguments
    if ($clean -match '^"([^"]+)"\s+(.+)$') {
        Start-Process -FilePath $Matches[1] -ArgumentList $Matches[2]
        return @{ ok = $true; summary = "Launched '$($Matches[1])' with arguments" }
    }

    # 3. Taskbar pinned & User/OneDrive/Public Desktop shortcuts (.lnk / .url)
    try {
        $tbDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
        $shortcutPool = @()
        if ($tbDir -and (Test-Path -LiteralPath $tbDir)) {
            $shortcutPool += @(Get-ChildItem -LiteralPath $tbDir -Filter '*.lnk' -ErrorAction SilentlyContinue)
        }
        foreach ($dDir in (Get-DesktopShortcutDirs)) {
            $shortcutPool += @(Get-ChildItem -LiteralPath $dDir -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in @('.lnk', '.url') })
        }
        if ($shortcutPool.Count -gt 0) {
            $exactSc = $shortcutPool | Where-Object { $_.BaseName -ieq $clean } | Select-Object -First 1
            $matchedSc = if ($exactSc) {
                $exactSc
            } else {
                $shortcutPool | Where-Object {
                    $_.BaseName -and $_.BaseName.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
                } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1
            }
            if ($matchedSc) {
                Start-Process -FilePath $matchedSc.FullName
                return @{ ok = $true; summary = "Launched shortcut '$($matchedSc.BaseName)'"; windowTitle = $matchedSc.BaseName }
            }
        }
    } catch {}

    # 4. Native Windows Start Menu / Store / MSIX app lookup via Get-StartApps
    try {
        $startApps = Get-StartApps -ErrorAction SilentlyContinue
        if ($startApps) {
            $exact = $startApps | Where-Object { $_.Name -ieq $clean } | Select-Object -First 1
            $matchedApp = if ($exact) {
                $exact
            } else {
                $startApps | Where-Object {
                    $_.Name -and $_.Name.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
                } | Sort-Object { $_.Name.Length } | Select-Object -First 1
            }
            if ($matchedApp -and $matchedApp.AppID) {
                Start-Process -FilePath 'explorer.exe' -ArgumentList "shell:AppsFolder\$($matchedApp.AppID)"
                return @{ ok = $true; summary = "Launched native Windows app '$($matchedApp.Name)'"; windowTitle = $matchedApp.Name }
            }
        }
    } catch {}

    # 5. Live Shell_TrayWnd taskbar button lookup (catches MSIX/PWA pins like ChatGPT, Claude, YT Music)
    try {
        $trayHwnd = [OmniDeskWin32Input]::FindWindow('Shell_TrayWnd', $null)
        if ($trayHwnd -ne [IntPtr]::Zero) {
            $trayEl = [System.Windows.Automation.AutomationElement]::FromHandle($trayHwnd)
            if ($trayEl) {
                $btnCond = New-Object System.Windows.Automation.PropertyCondition(
                    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                    [System.Windows.Automation.ControlType]::Button
                )
                $btns = $trayEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
                $bestBtn = $null
                $bestLen = 9999
                foreach ($el in $btns) {
                    $autoId = [string]$el.Current.AutomationId
                    if ($autoId -notlike 'Appid:*') { continue }
                    $rawName = ([string]$el.Current.Name -replace '\s+pinned$', '').Trim()
                    $baseName = ($rawName -replace '\s*[-–—]\s*\d+\s+running\s+windows?.*$', '').Trim()
                    if ($baseName -ieq $clean) {
                        $bestBtn = @{ name = $baseName; appId = ($autoId -replace '^Appid:\s*', '').Trim() }
                        break
                    }
                    if ($baseName -and $baseName.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and $baseName.Length -lt $bestLen) {
                        $bestLen = $baseName.Length
                        $bestBtn = @{ name = $baseName; appId = ($autoId -replace '^Appid:\s*', '').Trim() }
                    }
                }
                if ($bestBtn -and $bestBtn.appId) {
                    Start-Process -FilePath 'explorer.exe' -ArgumentList "shell:AppsFolder\$($bestBtn.appId)"
                    return @{ ok = $true; summary = "Launched taskbar app '$($bestBtn.name)'"; windowTitle = $bestBtn.name }
                }
            }
        }
    } catch {}

    # 6. Start Menu .lnk shortcuts
    try {
        $shortcutDirs = @(
            "$env:APPDATA\Microsoft\Windows\Start Menu\Programs",
            "$env:ProgramData\Microsoft\Windows\Start Menu\Programs"
        ) | Where-Object { $_ -and (Test-Path $_) }
        foreach ($dir in $shortcutDirs) {
            $lnk = Get-ChildItem -Path $dir -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | Where-Object {
                $_.BaseName -ieq $clean -or $_.BaseName.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
            } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1
            if ($lnk) {
                Start-Process -FilePath $lnk.FullName
                return @{ ok = $true; summary = "Launched Start Menu shortcut '$($lnk.BaseName)'"; windowTitle = $lnk.BaseName }
            }
        }
    } catch {}

    # 7. Common per-user install locations (Spotify, %LOCALAPPDATA%\Programs)
    if ($clean -match 'spotify' -and $env:APPDATA) {
        $spotifyExe = Join-Path $env:APPDATA 'Spotify\Spotify.exe'
        if (Test-Path -LiteralPath $spotifyExe) {
            Start-Process -FilePath $spotifyExe
            return @{ ok = $true; summary = "Launched 'Spotify'"; windowTitle = 'Spotify' }
        }
    }
    try {
        $localProgs = Join-Path $env:LOCALAPPDATA 'Programs'
        if ($localProgs -and (Test-Path -LiteralPath $localProgs)) {
            $dirMatch = Get-ChildItem -LiteralPath $localProgs -Directory -ErrorAction SilentlyContinue | Where-Object {
                $_.Name -ieq $clean -or $_.Name.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
            } | Sort-Object { $_.Name.Length } | Select-Object -First 1
            if ($dirMatch) {
                $exe = Get-ChildItem -LiteralPath $dirMatch.FullName -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object {
                    $_.BaseName -notmatch '(uninstall|update|helper|crash)'
                } | Sort-Object @{ Expression = { if ($_.BaseName -ieq $clean) { 0 } elseif ($_.BaseName -ieq $dirMatch.Name) { 1 } else { 2 } } }, @{ Expression = { $_.BaseName.Length } } | Select-Object -First 1
                if ($exe) {
                    Start-Process -FilePath $exe.FullName
                    return @{ ok = $true; summary = "Launched '$($exe.BaseName)'"; windowTitle = $exe.BaseName }
                }
            }
        }
    } catch {}

    # 8. Friendly alias & Windows Registry App Paths
    $aliasExe = switch ($clean.ToLowerInvariant()) {
        'google chrome' { 'chrome.exe' }
        'chrome' { 'chrome.exe' }
        'microsoft edge' { 'msedge.exe' }
        'edge' { 'msedge.exe' }
        'firefox' { 'firefox.exe' }
        'mozilla firefox' { 'firefox.exe' }
        'vs code' { 'Code.exe' }
        'visual studio code' { 'Code.exe' }
        'notepad' { 'notepad.exe' }
        'calculator' { 'calc.exe' }
        'windows terminal' { 'wt.exe' }
        'terminal' { 'wt.exe' }
        default { if ($clean -match '\.exe$') { $clean } else { "$clean.exe" } }
    }
    foreach ($hive in @('HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths')) {
        $regKey = Join-Path $hive $aliasExe
        if (Test-Path $regKey) {
            try {
                $exePath = (Get-ItemProperty -Path $regKey -ErrorAction SilentlyContinue).'(default)'
                if ($exePath -and (Test-Path -LiteralPath $exePath.Trim('"'))) {
                    Start-Process -FilePath $exePath.Trim('"')
                    return @{ ok = $true; summary = "Launched '$clean' via App Paths ($exePath)"; windowTitle = $clean }
                }
            } catch {}
        }
    }

    # 9. Fallback direct Start-Process (executable with or without args)
    try {
        if ($clean -match '^(\S+\.(?:exe|cmd|bat|lnk))\s+(.+)$') {
            Start-Process -FilePath $Matches[1] -ArgumentList $Matches[2]
            return @{ ok = $true; summary = "Launched '$($Matches[1])' with arguments" }
        }
        Start-Process -FilePath $aliasExe
        return @{ ok = $true; summary = "Launched application '$clean'"; windowTitle = $clean }
    } catch {
        try {
            Start-Process -FilePath $clean
            return @{ ok = $true; summary = "Launched application '$clean'"; windowTitle = $clean }
        } catch {
            return @{ ok = $false; summary = "Could not find installed app matching '$clean'." }
        }
    }
}

$actionOk = $true
$resolvedWindowTitle = $null
$notFoundFlag = $false
$availableWindowTitles = $null

switch ($action) {
    'move' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        $summary = "Moved cursor to ($x, $y)"
    }
    'hover' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        $summary = "Hovered cursor at ($x, $y)"
    }
    'click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 25
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
        Restore-UserCursorIfNeeded
        $summary = "Clicked at ($x, $y)"
    }
    'double_click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 25
        for ($i = 0; $i -lt 2; $i++) {
            [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
            [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 60
        }
        Restore-UserCursorIfNeeded
        $summary = "Double-clicked at ($x, $y)"
    }
    'right_click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 25
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_RIGHTUP, 0, 0, 0, [UIntPtr]::Zero)
        Restore-UserCursorIfNeeded
        $summary = "Right-clicked at ($x, $y)"
    }
    'middle_click' {
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 25
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, [UIntPtr]::Zero)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_MIDDLEUP, 0, 0, 0, [UIntPtr]::Zero)
        Restore-UserCursorIfNeeded
        $summary = "Middle-clicked at ($x, $y)"
    }
    'drag' {
        $toX = if ($null -ne $payload.to_x) { [int]$payload.to_x } else { $x + 120 }
        $toY = if ($null -ne $payload.to_y) { [int]$payload.to_y } else { $y }
        [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 35
        # Smooth 14-step cubic Bezier trajectory with smoothstep easing (prevents dropped drags)
        $steps = 14
        $dx = [double]($toX - $x)
        $dy = [double]($toY - $y)
        $dist = [Math]::Sqrt($dx * $dx + $dy * $dy)
        $nx = if ($dist -gt 0) { -$dy / $dist } else { 0.0 }
        $ny = if ($dist -gt 0) { $dx / $dist } else { 0.0 }
        $arc = [Math]::Min(32.0, $dist * 0.06)
        $p1x = $x + $dx * 0.33 + $nx * $arc
        $p1y = $y + $dy * 0.33 + $ny * $arc
        $p2x = $x + $dx * 0.67 + $nx * ($arc * 0.5)
        $p2y = $y + $dy * 0.67 + $ny * ($arc * 0.5)
        for ($i = 1; $i -le $steps; $i++) {
            $u = [double]$i / [double]$steps
            $t = $u * $u * (3.0 - 2.0 * $u)
            $mt = 1.0 - $t
            $curX = [int][Math]::Round($mt*$mt*$mt*$x + 3*$mt*$mt*$t*$p1x + 3*$mt*$t*$t*$p2x + $t*$t*$t*$toX)
            $curY = [int][Math]::Round($mt*$mt*$mt*$y + 3*$mt*$mt*$t*$p1y + 3*$mt*$t*$t*$p2y + $t*$t*$t*$toY)
            [void][OmniDeskWin32Input]::SetCursorPos($curX, $curY)
            Start-Sleep -Milliseconds 12
        }
        Start-Sleep -Milliseconds 25
        [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
        $summary = "Smooth-dragged from ($x, $y) to ($toX, $toY)"
    }
    'release_modifiers' {
        [OmniDeskWin32Input]::ReleaseAllModifiers()
        $summary = "Released all held keyboard modifiers and mouse buttons"
    }
    'scroll' {
        $deltaY = if ($null -ne $payload.delta) { [int]$payload.delta } elseif ($null -ne $payload.delta_y) { [int]$payload.delta_y } else { $null }
        $deltaX = if ($null -ne $payload.delta_x) { [int]$payload.delta_x } else { 0 }
        if ($null -eq $deltaY -and $deltaX -eq 0) { $deltaY = -360 }
        if ($x -ne 0 -or $y -ne 0) {
            [void][OmniDeskWin32Input]::SetCursorPos($x, $y)
        }
        $parts = @()
        if ($null -ne $deltaY -and $deltaY -ne 0) {
            [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_WHEEL, 0, 0, $deltaY, [UIntPtr]::Zero)
            $parts += "vertical $deltaY"
        }
        if ($deltaX -ne 0) {
            [OmniDeskWin32Input]::mouse_event([OmniDeskWin32Input]::MOUSEEVENTF_HWHEEL, 0, 0, $deltaX, [UIntPtr]::Zero)
            $parts += "horizontal $deltaX"
        }
        Restore-UserCursorIfNeeded
        $summary = "Scrolled $($parts -join ', ')"
    }
    'type' {
        $text = [string]$payload.text
        [OmniDeskWin32Input]::SendUnicodeText($text)
        $summary = "Typed $($text.Length) Unicode characters"
    }
    'hotkey' {
        $keys = [string]$payload.keys
        [OmniDeskWin32Input]::SendHotkeyChord($keys)
        $summary = "Sent hotkey $keys"
    }
    'focus_window' {
        $title = [string]$payload.window_title
        $win = [OmniDeskWin32Input]::FindWindowByTitle($title)
        if ($null -ne $win) {
            $actionOk = [OmniDeskWin32Input]::ActivateWindowReliably($win.Handle)
            if ($actionOk) {
                $resolvedWindowTitle = $win.Title
                $summary = "Focused window '$($win.Title)'"
            } else {
                $summary = "Windows did not foreground '$($win.Title)'."
            }
        } else {
            $actionOk = $false
            $notFoundFlag = $true
            $openList = [OmniDeskWin32Input]::ListVisibleWindows() | Select-Object -First 10 | ForEach-Object { $_.Title }
            $availableWindowTitles = @($openList)
            $summary = "No open window matched '$title'. Open windows: $($openList -join '; ')"
        }
    }
    'minimize_window' {
        $title = [string]$payload.window_title
        $win = [OmniDeskWin32Input]::FindWindowByTitle($title)
        if ($null -eq $win) {
            $actionOk = $false
            $notFoundFlag = $true
            $openList = [OmniDeskWin32Input]::ListVisibleWindows() | Select-Object -First 10 | ForEach-Object { $_.Title }
            $availableWindowTitles = @($openList)
            $summary = "No open window matched '$title' to minimize."
        } else {
            [void][OmniDeskWin32Input]::ShowWindow($win.Handle, 6)
            $resolvedWindowTitle = $win.Title
            $summary = "Minimized window '$($win.Title)'"
        }
    }
    'maximize_window' {
        $title = [string]$payload.window_title
        $win = [OmniDeskWin32Input]::FindWindowByTitle($title)
        if ($null -eq $win) {
            $actionOk = $false
            $notFoundFlag = $true
            $openList = [OmniDeskWin32Input]::ListVisibleWindows() | Select-Object -First 10 | ForEach-Object { $_.Title }
            $availableWindowTitles = @($openList)
            $summary = "No open window matched '$title' to maximize."
        } else {
            [void][OmniDeskWin32Input]::ShowWindow($win.Handle, 3)
            $resolvedWindowTitle = $win.Title
            $summary = "Maximized window '$($win.Title)'"
        }
    }
    'launch_app' {
        $appTarget = [string]$payload.text
        if ([string]::IsNullOrWhiteSpace($appTarget)) {
            $appTarget = [string]$payload.window_title
        }
        $appTarget = $appTarget.Trim()
        if ([string]::IsNullOrWhiteSpace($appTarget)) {
            $actionOk = $false
            $summary = "Application target is required for launch_app."
        } else {
            $launched = Resolve-AndLaunchNativeApp -AppTarget $appTarget
            $actionOk = [bool]$launched.ok
            $summary = [string]$launched.summary
            if ($launched.windowTitle) { $resolvedWindowTitle = [string]$launched.windowTitle }
        }
    }
    'list_apps' {
        $query = if ($payload.query) { [string]$payload.query } elseif ($payload.text) { [string]$payload.text } else { '' }
        $apps = @(Get-InstalledDesktopApps -Query $query)
        $extraData = [ordered]@{ apps = $apps; count = $apps.Count }
        $summary = if ($query) {
            "Found $($apps.Count) PC app(s) matching '$query'"
        } else {
            "Listed $($apps.Count) PC apps (taskbar, running, desktop, and installed)"
        }
    }
    'get_foreground' {
        $activeTitle = [OmniDeskWin32Input]::GetActiveWindowTitle()
        $extraData = $activeTitle
        $summary = "Active window: $activeTitle"
    }
    'clipboard_get' {
        $clipText = Get-Clipboard -Raw -ErrorAction SilentlyContinue
        if ($null -eq $clipText) { $clipText = '' }
        $extraData = [string]$clipText
        $summary = "Read $($extraData.Length) characters from clipboard"
    }
    'clipboard_set' {
        $clipVal = [string]$payload.text
        Set-Clipboard -Value $clipVal
        $summary = "Wrote $($clipVal.Length) characters to clipboard"
    }
    default {
        throw "Unsupported desktop action: $action"
    }
}

$output = [ordered]@{
    ok      = $actionOk
    action  = $action
    summary = $summary
}
if ($null -ne $extraData) {
    $output.data = $extraData
}
if ($null -ne $resolvedWindowTitle) {
    $output.windowTitle = $resolvedWindowTitle
}
if ($notFoundFlag) {
    $output.notFound = $true
}
if ($null -ne $availableWindowTitles) {
    $output.availableWindows = $availableWindowTitles
}
$output | ConvertTo-Json -Depth 6 -Compress
