$ErrorActionPreference = 'Stop'

# UTF-8 without BOM on both stdin and stdout so Unicode text (Arabic, emojis, arrows)
# round-trips cleanly with Node.js without OEM code-page corruption.
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class OmniDeskPersistentWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct LASTINPUTINFO {
        public uint cbSize;
        public uint dwTime;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("shcore.dll")]
    public static extern int SetProcessDpiAwareness(int awareness);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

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

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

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
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch { }
        try {
            if (SetProcessDpiAwareness(2) == 0) return;
        } catch { }
        try { SetProcessDPIAware(); } catch { }
    }

    public static uint GetIdleTimeMs() {
        LASTINPUTINFO info = new LASTINPUTINFO();
        info.cbSize = (uint)Marshal.SizeOf(info);
        if (!GetLastInputInfo(ref info)) return 0;
        uint tickCount = (uint)Environment.TickCount;
        return unchecked(tickCount - info.dwTime);
    }

    public static string GetActiveWindowTitle() {
        IntPtr hWnd = GetForegroundWindow();
        if (hWnd == IntPtr.Zero) return "";
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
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
                try { procName = Process.GetProcessById(pid).ProcessName; } catch { procName = ""; }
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

    public static TopWindowEntry FindWindowByTitle(string query) {
        if (string.IsNullOrWhiteSpace(query)) return null;
        string needle = query.Trim();
        string lowerNeedle = needle.ToLowerInvariant();
        string aliasProc = ResolveProcessAlias(needle);
        bool wantsOmniDeskConsole = lowerNeedle.Contains("omnidesk") && (lowerNeedle.Contains("console") || lowerNeedle.Contains("control") || lowerNeedle == "omnidesk" || lowerNeedle == "omnidesk mcp");
        string[] tokens = lowerNeedle.Split(new char[] { ' ', '-', '|', '_' }, StringSplitOptions.RemoveEmptyEntries);

        var windows = ListTopWindows();
        TopWindowEntry best = null;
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
                if (w.Minimized) score += 200;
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
            case 0x21: case 0x22: case 0x23: case 0x24:
            case 0x25: case 0x26: case 0x27: case 0x28:
            case 0x2C: case 0x2D: case 0x2E:
            case 0x5B: case 0x5C: case 0x5D:
            case 0xAD: case 0xAE: case 0xAF:
            case 0xB0: case 0xB1: case 0xB2: case 0xB3:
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
                    tokens.Add("+");
                }
            } else {
                current.Append(ch);
            }
        }
        if (current.Length > 0) tokens.Add(current.ToString().Trim());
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
        if (vks.Count == 0) throw new ArgumentException("Could not resolve any virtual keys from hotkey: " + keys);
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
            0x11, 0xA2, 0xA3,
            0x10, 0xA0, 0xA1,
            0x12, 0xA4, 0xA5,
            0x5B, 0x5C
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

[OmniDeskPersistentWin32]::EnablePerMonitorDpi()

$script:winrtReady = $false
$script:ocrEngine = $null
$script:asTaskGeneric = $null

function Initialize-WinRtOcr {
    if ($script:winrtReady -and $null -ne $script:ocrEngine) { return }
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
    [void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
    [void][Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType = WindowsRuntime]
    $script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $engine) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
    }
    $script:ocrEngine = $engine
    $script:winrtReady = $true
}

function Await-WinRtTask($WinRtTask, $ResultType) {
    $asTask = $script:asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

function Test-IsOwnOmniDeskWindow {
    param([string]$Title, [string]$ProcessName)
    if ($Title -eq 'OmniDesk Capsule' -or $Title -eq 'OmniDesk Edge Glow') { return $true }
    if ($Title -match '^OmniDesk MCP\s*[-—]\s*Windows Computer Use') { return $true }
    if ($ProcessName -ieq 'OmniDesk MCP' -and $Title -notmatch '(Google Chrome|Microsoft Edge|Mozilla Firefox)') { return $true }
    return $false
}

function Get-VirtualScreenBounds {
    $vx = [OmniDeskPersistentWin32]::GetSystemMetrics(76)
    $vy = [OmniDeskPersistentWin32]::GetSystemMetrics(77)
    $vw = [OmniDeskPersistentWin32]::GetSystemMetrics(78)
    $vh = [OmniDeskPersistentWin32]::GetSystemMetrics(79)
    if ($vw -gt 0 -and $vh -gt 0) {
        return New-Object System.Drawing.Rectangle($vx, $vy, $vw, $vh)
    }
    $vb = [System.Windows.Forms.SystemInformation]::VirtualScreen
    if ($vb.Width -gt 0 -and $vb.Height -gt 0) { return $vb }
    return [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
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
        $trayHwnd = [OmniDeskPersistentWin32]::FindWindow('Shell_TrayWnd', $null)
        if ($trayHwnd -eq [IntPtr]::Zero) { return @{ buttons = @(); apps = @() } }
        $trayEl = [System.Windows.Automation.AutomationElement]::FromHandle($trayHwnd)
        if (-not $trayEl) { return @{ buttons = @(); apps = @() } }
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

function Invoke-DesktopInspect {
    param($payload)
    $fgHandle = [OmniDeskPersistentWin32]::GetForegroundWindow()
    $fgTitleBuf = New-Object System.Text.StringBuilder 512
    [void][OmniDeskPersistentWin32]::GetWindowText($fgHandle, $fgTitleBuf, $fgTitleBuf.Capacity)
    $activeTitle = $fgTitleBuf.ToString()

    $topWindows = [OmniDeskPersistentWin32]::ListTopWindows()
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
                    if ([string]::IsNullOrWhiteSpace($name) -or $rect.Width -le 0 -or $rect.Height -le 0) { continue }
                    if ([double]::IsInfinity($rect.X) -or [double]::IsInfinity($rect.Y)) { continue }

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
        } catch {}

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

    $captureBounds = Get-VirtualScreenBounds
    $screenshotDataUrl = $null
    $screenshotSize = $null

    if ($payload.include_screenshot -eq $true) {
        $bmp = $null; $gfx = $null; $scaled = $null; $sg = $null; $ms = $null
        try {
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
            $screenshotSize = [ordered]@{ width = $targetW; height = $targetH }
        } finally {
            if ($ms) { $ms.Dispose() }
            if ($sg) { $sg.Dispose() }
            if ($scaled) { $scaled.Dispose() }
            if ($gfx) { $gfx.Dispose() }
            if ($bmp) { $bmp.Dispose() }
        }
    }

    return [ordered]@{
        timestamp         = (Get-Date).ToUniversalTime().ToString('o')
        activeWindow      = $activeTitle
        windows           = $windows
        taskbarApps       = $taskbarApps
        uiTree            = $uiTree
        screenshotDataUrl = $screenshotDataUrl
        screenshotSize    = $screenshotSize
        resolution        = [ordered]@{ width = $captureBounds.Width; height = $captureBounds.Height }
        virtualBounds     = [ordered]@{
            x = $captureBounds.X; y = $captureBounds.Y; width = $captureBounds.Width; height = $captureBounds.Height
        }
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

function Find-OcrTargetWindow {
    param([string]$Needle)
    if ([string]::IsNullOrWhiteSpace($Needle)) { return $null }
    $topWindows = [OmniDeskPersistentWin32]::ListTopWindows()
    return $topWindows | Where-Object {
        $_.Title.IndexOf($Needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        $_.ProcessName.IndexOf($Needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    } | Select-Object -First 1
}

function New-WindowOcrCapture {
    param($Window)
    $rect = New-Object 'OmniDeskPersistentWin32+RECT'
    if (-not [OmniDeskPersistentWin32]::GetWindowRect($Window.Handle, [ref]$rect)) { return $null }
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    if ($width -lt 8 -or $height -lt 8) { return $null }

    $bmp = New-Object System.Drawing.Bitmap $width, $height
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    $printed = $false
    $hdc = [IntPtr]::Zero
    try {
        $hdc = $gfx.GetHdc()
        $printed = [OmniDeskPersistentWin32]::PrintWindow($Window.Handle, $hdc, 2)
    } finally {
        if ($hdc -ne [IntPtr]::Zero) { $gfx.ReleaseHdc($hdc) }
    }

    $targetIsForeground = ($Window.Handle -eq [OmniDeskPersistentWin32]::GetForegroundWindow())
    # Screen pixels of a covered window belong to the window in front. Copy the
    # screen only when this window is actually in front and PrintWindow failed.
    if (((-not $printed) -or (Test-BitmapMostlyBlack $bmp)) -and $targetIsForeground) {
        $gfx.CopyFromScreen(
            (New-Object System.Drawing.Point($rect.Left, $rect.Top)),
            [System.Drawing.Point]::Empty,
            (New-Object System.Drawing.Size($width, $height))
        )
    } elseif (-not $printed) {
        $gfx.Dispose()
        $bmp.Dispose()
        return $null
    }
    $gfx.Dispose()
    return @{ Bitmap = $bmp; X = $rect.Left; Y = $rect.Top }
}

function Invoke-UiAutomationAction {
    param($payload)
    $windowTitle = [string]$payload.window_title
    $name = [string]$payload.name
    $controlType = [string]$payload.control_type
    $action = [string]$payload.action
    $text = [string]$payload.text
    $targetX = if ($null -ne $payload.x) { [int]$payload.x } else { $null }
    $targetY = if ($null -ne $payload.y) { [int]$payload.y } else { $null }
    $window = [OmniDeskPersistentWin32]::ListTopWindows() | Where-Object {
        $_.Title.IndexOf($windowTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        $_.ProcessName.IndexOf($windowTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    } | Select-Object -First 1
    if (-not $window) { return [ordered]@{ ok = $false; summary = "No open window matched '$windowTitle'." } }
    if ($window.Minimized) { return [ordered]@{ ok = $false; summary = "Window '$($window.Title)' is minimized." } }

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
        return [ordered]@{ ok = $false; summary = "UI Automation match for '$name' was not unique." }
    }
    $target = $matches[0]
    if ([bool]$target.Current.IsPassword -and $action -eq 'set_value') {
        return [ordered]@{ ok = $false; summary = 'Refused to set a password field through UI Automation.' }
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
        return [ordered]@{ ok = $true; action = $action; summary = "UI Automation $action on '$name'." }
    } catch {
        return [ordered]@{ ok = $false; summary = $_.Exception.Message }
    }
}

function Invoke-WinRtOcr {
    param($payload)
    Initialize-WinRtOcr
    $screenBounds = Get-VirtualScreenBounds
    $originX = $screenBounds.X
    $originY = $screenBounds.Y
    $bmp = $null; $gfx = $null; $ms = $null; $ras = $null; $writer = $null; $softwareBitmap = $null
    try {
        $needle = if ($payload) { [string]$payload.window_title } else { '' }
        if (-not [string]::IsNullOrWhiteSpace($needle)) {
            $target = Find-OcrTargetWindow $needle
            if (-not $target -or $target.Minimized) {
                return [ordered]@{ ok = $true; blocks = @() }
            }
            $capture = New-WindowOcrCapture $target
            if (-not $capture) {
                return [ordered]@{ ok = $true; blocks = @() }
            }
            $bmp = $capture.Bitmap
            $originX = $capture.X
            $originY = $capture.Y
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
        $writer.Dispose(); $writer = $null
        $ras.Seek(0)

        $decoder = Await-WinRtTask ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $softwareBitmap = Await-WinRtTask ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $ocrResult = Await-WinRtTask ($script:ocrEngine.RecognizeAsync($softwareBitmap)) ([Windows.Media.Ocr.OcrResult])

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
        return [ordered]@{ ok = $true; blocks = $blocks }
    } finally {
        if ($softwareBitmap) { $softwareBitmap.Dispose() }
        if ($writer) { $writer.Dispose() }
        if ($ras) { $ras.Dispose() }
        if ($ms) { $ms.Dispose() }
        if ($gfx) { $gfx.Dispose() }
        if ($bmp) { $bmp.Dispose() }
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

    try {
        $trayHwnd = [OmniDeskPersistentWin32]::FindWindow('Shell_TrayWnd', $null)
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

    $taskbarDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
    if ($taskbarDir -and (Test-Path -LiteralPath $taskbarDir)) {
        try {
            Get-ChildItem -LiteralPath $taskbarDir -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
                & $addApp $_.BaseName 'taskbar' $_.FullName
            }
        } catch {}
    }

    try {
        [OmniDeskPersistentWin32]::ListTopWindows() | ForEach-Object {
            $label = if ($_.ProcessName) { $_.ProcessName } else { $_.Title }
            if ($label) { & $addApp $label 'running' $_.Title }
        }
    } catch {}

    foreach ($dDir in (Get-DesktopShortcutDirs)) {
        try {
            Get-ChildItem -LiteralPath $dDir -ErrorAction SilentlyContinue | Where-Object {
                $_.Extension -in @('.lnk', '.url')
            } | ForEach-Object {
                & $addApp $_.BaseName 'desktop' $_.FullName
            }
        } catch {}
    }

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
    if ([string]::IsNullOrWhiteSpace($clean)) { return @{ ok = $false; summary = 'Application target is empty.' } }
    if ($clean -match '^[a-zA-Z][a-zA-Z0-9+\-.]*://') {
        Start-Process -FilePath $clean
        return @{ ok = $true; summary = "Opened URI '$clean'" }
    }
    if (Test-Path -LiteralPath $clean) {
        Start-Process -FilePath $clean
        return @{ ok = $true; summary = "Launched '$clean'" }
    }
    if ($clean -match '^"([^"]+)"\s+(.+)$') {
        Start-Process -FilePath $Matches[1] -ArgumentList $Matches[2]
        return @{ ok = $true; summary = "Launched '$($Matches[1])' with arguments" }
    }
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
            $matchedSc = if ($exactSc) { $exactSc } else {
                $shortcutPool | Where-Object { $_.BaseName -and $_.BaseName.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1
            }
            if ($matchedSc) {
                Start-Process -FilePath $matchedSc.FullName
                return @{ ok = $true; summary = "Launched shortcut '$($matchedSc.BaseName)'"; windowTitle = $matchedSc.BaseName }
            }
        }
    } catch {}
    try {
        $startApps = Get-StartApps -ErrorAction SilentlyContinue
        if ($startApps) {
            $exact = $startApps | Where-Object { $_.Name -ieq $clean } | Select-Object -First 1
            $matchedApp = if ($exact) { $exact } else {
                $startApps | Where-Object { $_.Name -and $_.Name.IndexOf($clean, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | Sort-Object { $_.Name.Length } | Select-Object -First 1
            }
            if ($matchedApp -and $matchedApp.AppID) {
                Start-Process -FilePath 'explorer.exe' -ArgumentList "shell:AppsFolder\$($matchedApp.AppID)"
                return @{ ok = $true; summary = "Launched native Windows app '$($matchedApp.Name)'"; windowTitle = $matchedApp.Name }
            }
        }
    } catch {}
    try {
        $trayHwnd = [OmniDeskPersistentWin32]::FindWindow('Shell_TrayWnd', $null)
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
    $aliasExe = switch ($clean.ToLowerInvariant()) {
        'google chrome' { 'chrome.exe' } 'chrome' { 'chrome.exe' }
        'microsoft edge' { 'msedge.exe' } 'edge' { 'msedge.exe' }
        'firefox' { 'firefox.exe' } 'mozilla firefox' { 'firefox.exe' }
        'vs code' { 'Code.exe' } 'visual studio code' { 'Code.exe' }
        'notepad' { 'notepad.exe' } 'calculator' { 'calc.exe' }
        'windows terminal' { 'wt.exe' } 'terminal' { 'wt.exe' }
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

function Invoke-DesktopAction {
    param($payload)
    $action = [string]$payload.action
    $x = if ($null -ne $payload.x) { [int]$payload.x } else { 0 }
    $y = if ($null -ne $payload.y) { [int]$payload.y } else { 0 }
    $restoreCursor = ($payload.restore_cursor -eq $true)
    $savedPoint = New-Object OmniDeskPersistentWin32+POINT
    $hasSavedCursor = $false
    if ($restoreCursor) {
        $hasSavedCursor = [OmniDeskPersistentWin32]::GetCursorPos([ref]$savedPoint)
    }
    $extraData = $null
    $actionOk = $true
    $resolvedWindowTitle = $null
    $notFoundFlag = $false
    $availableWindowTitles = $null

    $restoreFn = {
        if ($restoreCursor -and $hasSavedCursor) {
            Start-Sleep -Milliseconds 12
            [void][OmniDeskPersistentWin32]::SetCursorPos($savedPoint.X, $savedPoint.Y)
        }
    }

    switch ($action) {
        'move' {
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            $summary = "Moved cursor to ($x, $y)"
        }
        'hover' {
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            $summary = "Hovered cursor at ($x, $y)"
        }
        'click' {
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            Start-Sleep -Milliseconds 25
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
            & $restoreFn
            $summary = "Clicked at ($x, $y)"
        }
        'double_click' {
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            Start-Sleep -Milliseconds 25
            for ($i = 0; $i -lt 2; $i++) {
                [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
                [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
                Start-Sleep -Milliseconds 60
            }
            & $restoreFn
            $summary = "Double-clicked at ($x, $y)"
        }
        'right_click' {
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            Start-Sleep -Milliseconds 25
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, [UIntPtr]::Zero)
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_RIGHTUP, 0, 0, 0, [UIntPtr]::Zero)
            & $restoreFn
            $summary = "Right-clicked at ($x, $y)"
        }
        'middle_click' {
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            Start-Sleep -Milliseconds 25
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_MIDDLEDOWN, 0, 0, 0, [UIntPtr]::Zero)
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_MIDDLEUP, 0, 0, 0, [UIntPtr]::Zero)
            & $restoreFn
            $summary = "Middle-clicked at ($x, $y)"
        }
        'drag' {
            $toX = if ($null -ne $payload.to_x) { [int]$payload.to_x } else { $x + 120 }
            $toY = if ($null -ne $payload.to_y) { [int]$payload.to_y } else { $y }
            [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y)
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 35
            $steps = 14
            $dx = [double]($toX - $x); $dy = [double]($toY - $y)
            $dist = [Math]::Sqrt($dx * $dx + $dy * $dy)
            $nx = if ($dist -gt 0) { -$dy / $dist } else { 0.0 }
            $ny = if ($dist -gt 0) { $dx / $dist } else { 0.0 }
            $arc = [Math]::Min(32.0, $dist * 0.06)
            $p1x = $x + $dx * 0.33 + $nx * $arc; $p1y = $y + $dy * 0.33 + $ny * $arc
            $p2x = $x + $dx * 0.67 + $nx * ($arc * 0.5); $p2y = $y + $dy * 0.67 + $ny * ($arc * 0.5)
            for ($i = 1; $i -le $steps; $i++) {
                $u = [double]$i / [double]$steps
                $t = $u * $u * (3.0 - 2.0 * $u); $mt = 1.0 - $t
                $curX = [int][Math]::Round($mt*$mt*$mt*$x + 3*$mt*$mt*$t*$p1x + 3*$mt*$t*$t*$p2x + $t*$t*$t*$toX)
                $curY = [int][Math]::Round($mt*$mt*$mt*$y + 3*$mt*$mt*$t*$p1y + 3*$mt*$t*$t*$p2y + $t*$t*$t*$toY)
                [void][OmniDeskPersistentWin32]::SetCursorPos($curX, $curY)
                Start-Sleep -Milliseconds 12
            }
            Start-Sleep -Milliseconds 25
            [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
            $summary = "Smooth-dragged from ($x, $y) to ($toX, $toY)"
        }
        'release_modifiers' {
            [OmniDeskPersistentWin32]::ReleaseAllModifiers()
            $summary = "Released all held keyboard modifiers and mouse buttons"
        }
        'scroll' {
            $deltaY = if ($null -ne $payload.delta) { [int]$payload.delta } elseif ($null -ne $payload.delta_y) { [int]$payload.delta_y } else { $null }
            $deltaX = if ($null -ne $payload.delta_x) { [int]$payload.delta_x } else { 0 }
            if ($null -eq $deltaY -and $deltaX -eq 0) { $deltaY = -360 }
            if ($x -ne 0 -or $y -ne 0) { [void][OmniDeskPersistentWin32]::SetCursorPos($x, $y) }
            $parts = @()
            if ($null -ne $deltaY -and $deltaY -ne 0) {
                [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_WHEEL, 0, 0, $deltaY, [UIntPtr]::Zero)
                $parts += "vertical $deltaY"
            }
            if ($deltaX -ne 0) {
                [OmniDeskPersistentWin32]::mouse_event([OmniDeskPersistentWin32]::MOUSEEVENTF_HWHEEL, 0, 0, $deltaX, [UIntPtr]::Zero)
                $parts += "horizontal $deltaX"
            }
            & $restoreFn
            $summary = "Scrolled $($parts -join ', ')"
        }
        'type' {
            $text = [string]$payload.text
            [OmniDeskPersistentWin32]::SendUnicodeText($text)
            $summary = "Typed $($text.Length) Unicode characters"
        }
        'hotkey' {
            $keys = [string]$payload.keys
            [OmniDeskPersistentWin32]::SendHotkeyChord($keys)
            $summary = "Sent hotkey $keys"
        }
        'focus_window' {
            $title = [string]$payload.window_title
            $win = [OmniDeskPersistentWin32]::FindWindowByTitle($title)
            if ($null -ne $win) {
                $actionOk = [OmniDeskPersistentWin32]::ActivateWindowReliably($win.Handle)
                if ($actionOk) {
                    $resolvedWindowTitle = $win.Title
                    $summary = "Focused window '$($win.Title)'"
                } else {
                    $summary = "Windows did not foreground '$($win.Title)'."
                }
            } else {
                $actionOk = $false; $notFoundFlag = $true
                $openList = [OmniDeskPersistentWin32]::ListTopWindows() | Select-Object -First 10 | ForEach-Object { $_.Title }
                $availableWindowTitles = @($openList)
                $summary = "No open window matched '$title'. Open windows: $($openList -join '; ')"
            }
        }
        'minimize_window' {
            $title = [string]$payload.window_title
            $win = [OmniDeskPersistentWin32]::FindWindowByTitle($title)
            if ($null -eq $win) {
                $actionOk = $false; $notFoundFlag = $true
                $openList = [OmniDeskPersistentWin32]::ListTopWindows() | Select-Object -First 10 | ForEach-Object { $_.Title }
                $availableWindowTitles = @($openList)
                $summary = "No open window matched '$title' to minimize."
            } else {
                [void][OmniDeskPersistentWin32]::ShowWindow($win.Handle, 6)
                $resolvedWindowTitle = $win.Title
                $summary = "Minimized window '$($win.Title)'"
            }
        }
        'maximize_window' {
            $title = [string]$payload.window_title
            $win = [OmniDeskPersistentWin32]::FindWindowByTitle($title)
            if ($null -eq $win) {
                $actionOk = $false; $notFoundFlag = $true
                $openList = [OmniDeskPersistentWin32]::ListTopWindows() | Select-Object -First 10 | ForEach-Object { $_.Title }
                $availableWindowTitles = @($openList)
                $summary = "No open window matched '$title' to maximize."
            } else {
                [void][OmniDeskPersistentWin32]::ShowWindow($win.Handle, 3)
                $resolvedWindowTitle = $win.Title
                $summary = "Maximized window '$($win.Title)'"
            }
        }
        'launch_app' {
            $appTarget = [string]$payload.text
            if ([string]::IsNullOrWhiteSpace($appTarget)) { $appTarget = [string]$payload.window_title }
            $appTarget = $appTarget.Trim()
            if ([string]::IsNullOrWhiteSpace($appTarget)) {
                $actionOk = $false; $summary = "Application target is required for launch_app."
            } else {
                $launched = Resolve-AndLaunchNativeApp -AppTarget $appTarget
                $actionOk = [bool]$launched.ok; $summary = [string]$launched.summary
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
            $activeTitle = [OmniDeskPersistentWin32]::GetActiveWindowTitle()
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

    $output = [ordered]@{ ok = $actionOk; action = $action; summary = $summary }
    if ($null -ne $extraData) { $output.data = $extraData }
    if ($null -ne $resolvedWindowTitle) { $output.windowTitle = $resolvedWindowTitle }
    if ($notFoundFlag) { $output.notFound = $true }
    if ($null -ne $availableWindowTitles) { $output.availableWindows = $availableWindowTitles }
    return $output
}

# Signal ready to parent Node process once Win32 + UIA assemblies are compiled & loaded
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }

    $reqId = ''
    try {
        $req = $trimmed | ConvertFrom-Json
        $reqId = [string]$req.id
        $op = [string]$req.op
        $payload = $req.payload

        $result = switch ($op) {
            'ping'            { [ordered]@{ pong = $true } }
            'idle_ms'         { [ordered]@{ idleMs = [int]([OmniDeskPersistentWin32]::GetIdleTimeMs()) } }
            'get_foreground'  { [ordered]@{ ok = $true; data = [OmniDeskPersistentWin32]::GetActiveWindowTitle() } }
            'desktop_inspect' { Invoke-DesktopInspect -payload $payload }
            'desktop_action'  { Invoke-DesktopAction -payload $payload }
            'winrt_ocr'       { Invoke-WinRtOcr -payload $payload }
            'uia_action'      { Invoke-UiAutomationAction -payload $payload }
            'shutdown'        { $null }
            default           { throw "Unsupported worker op: $op" }
        }

        if ($op -eq 'shutdown') {
            $resp = [ordered]@{ id = $reqId; ok = $true; result = [ordered]@{ closed = $true } } | ConvertTo-Json -Depth 4 -Compress
            [Console]::Out.WriteLine($resp)
            [Console]::Out.Flush()
            break
        }

        $respJson = [ordered]@{ id = $reqId; ok = $true; result = $result } | ConvertTo-Json -Depth 7 -Compress
        [Console]::Out.WriteLine($respJson)
        [Console]::Out.Flush()
    } catch {
        $errMsg = $_.Exception.Message
        $errJson = [ordered]@{ id = $reqId; ok = $false; error = $errMsg } | ConvertTo-Json -Depth 3 -Compress
        [Console]::Out.WriteLine($errJson)
        [Console]::Out.Flush()
    }
}
