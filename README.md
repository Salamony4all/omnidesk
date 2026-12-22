# OmniDesk MCP (v1.7.0)

OmniDesk runs a local MCP server and desktop console for Windows. Control desktop apps and browsers, switch models, run voice commands (cloud or optional local ASR), stream your live desktop to your phone in 30–60 FPS WebRTC video over Wi-Fi, Tailscale, or Cloudflare HTTPS Tunnel, and manage screen sharing from a minimal floating capsule.

## Download for Windows 10 / 11

| Package | Best For | Download |
| --- | --- | --- |
| **Installer (NSIS)** | Recommended — tray icon, shortcuts, and automatic updates | [**`OmniDesk-MCP-Setup-1.7.0.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.7.0/OmniDesk-MCP-Setup-1.7.0.exe) |
| **Portable** | Run directly from any folder with zero install | [**`OmniDesk-MCP-Portable-1.7.0.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.7.0/OmniDesk-MCP-Portable-1.7.0.exe) |
| **Checksums** | SHA-256 verification for Windows executables | [**`SHA256SUMS.txt`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.7.0/SHA256SUMS.txt) |
| **All Releases** | Latest builds and release notes | [**Releases Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **Windows SmartScreen:** Personal releases are unsigned by default. On first launch, click **More info → Run anyway**.

## Auto-Updates & Startup Update Detection

OmniDesk automatically checks GitHub Releases shortly after startup (plus every 4 hours and on PC wake/resume when stale) using `electron-updater` and `latest.yml`.

- **Automatic Startup Detection:** Enabled by default and configurable under **Settings → Updates & Shell → Check for Updates Automatically on Startup** (supports both **Stable** and **Beta** channels).
- **In-Console & Tray Notifications:** When a newer release is detected, a dismissible banner appears in the Console and the Windows System Tray menu/tooltip updates automatically.
- **Safe Installed Updates (NSIS):** Click **Download Update** directly from the banner or **Settings → Updates & Shell**, then select **Restart & Install**. If an external MCP host task is mid-flight, installation is safely deferred until idle. All configuration, sessions, and DPAPI-encrypted provider keys under `%APPDATA%\OmniDesk MCP\` are preserved.
- **Portable Edition:** Startup detection alerts you when a new version is published; close the running copy and replace it with the new `OmniDesk-MCP-Portable-*.exe`.

## What's New in v1.7.0

- **Startup Auto-Update Detection & In-Console Update Banner.** Automatically detects new GitHub Releases at launch, surfaces a clean 1-click Download / Restart & Install banner in the Console and System Tray, and lets you toggle startup checking anytime in **Settings → Updates & Shell**.
- **1-Click Phone Remote Revive & Reconnect Codes.** Revive phone-to-PC connectivity with a single click even while the PC screen is locked or off, see live lock/sleep telemetry on your phone, and use a 6-digit session code to reconnect when needed.
- **Double-`Esc` Hard Stop, 300ms Calm Pre-Click Guard & Physical Takeover.** Instant double-`Esc` emergency stop across the Console and Floating Capsule, a calm 300ms pre-click pause before desktop clicks, and automatic yield whenever you physically move the mouse or type.
- **`Guide` & `Dry Run` Safety Modes + Screenshot-Excluded HUD & Self-Click Proof Confirm Cards.** Switch safety policy between `Full`, `Confirm Risky`, `Guide` (visual overlays only), `Dry Run` (simulated actions), and `Read Only`. Floating HUD overlays and Confirm Cards stay excluded from captures and protected against synthetic self-clicks.
- **1-Click Non-Destructive MCP Host Auto-Install & System Doctor.** Configure Claude Desktop, Codex, Cursor, Windsurf, and Antigravity in one click with timestamped backups, and run **System Doctor** in **Connect & Doctor** to diagnose runtime, provider, capture, safety, and remote health.
- **Optional Fast Verifier Model, Secret-Redacted Session Memory & `SHA256SUMS.txt`.** Optional fast verification model for quick post-action checks, automatic secret redaction in rolling session memory, and SHA-256 release checksums.

## Key Features

- **Priority Control Model** — MCP hosts have first priority, followed by local chat and then voice. Passive sharing can continue during a handoff.
- **17 MCP Tools (`stdio` & HTTP)** — UI Automation compiler (`compile_ui`, `find_element`, `smart_click`), `annotate_screen`, batched `run_steps`, desktop & Chrome/Edge CDP control, clipboard, shell/filesystem, `pause_for_user`, and background dev servers.
- **Chat-First Phone Remote & 30–60 FPS WebRTC Video** — Lightweight chat-only mode by default with on-demand hardware-accelerated WebRTC live streaming (`Fluid` / `Balanced` / `Saver`), WebSocket GPU `<canvas>` fallback, and sub-30ms touch/drag/cursor gliding over LAN, Tailscale, or built-in Cloudflare HTTPS Tunnel.
- **Multi-Provider Keys & Live Switcher** — Encrypted local keys for Google AI (Free/Billed auto-fallback), Anthropic, Ollama, OpenRouter, NVIDIA NIM, and OpenAI-compatible endpoints, mirrored live across Settings, Header, and Floating Capsule.
- **Built-in Safeguards** — Cheapest-first observation (UIA → WinRT OCR → optional in-memory screenshot, never written to disk), `NO_VISION` privacy mode, 1s human-idle yield, password redaction, and `Win+L` / `Ctrl+Alt+Del` hard blocks.

## Quick Setup

### Development
```bash
npm install
npm test
npm run test:e2e
npm run dev
```
Console & HTTP MCP run on `http://127.0.0.1:3000` (dev) or `http://127.0.0.1:3840` (Windows `.exe`). Local `stdio` MCP: `npm run mcp:stdio`.

The end-to-end test runs the built server on loopback with a temporary profile and a simulated browser connection. It exercises MCP handoff, delayed controls, batch verification, hard stop, and resume. It requires no provider keys or desktop capture.

### Live controls, voice & handoffs

The console and floating capsule show who has control, the active safety policy dropdown, and the state of screen sharing, voice, and AI voice output mute.
- **Gemini Live Voice / Screen** uses a Google AI key. Starting **Screen** alone sends changed frames to Gemini without opening the microphone, playing audio, or accepting live tool calls. Muting **AI voice** silences spoken output while keeping voice commands and tool execution active.
- **Local ASR (optional)** can be downloaded after install in **Settings → Voice** (Whisper Tiny / Base / Small) to transcribe spoken commands locally and route them through your currently selected text/agent provider.

When an MCP host takes control, voice stops and an existing screen stream continues in view-only mode. Restart voice explicitly after the host releases control. **Pause host** only pauses external MCP actions. **Stop** ends automation and the live session.

If a batch stops, its recovery details identify the last verified step, steps with uncertain results, and the first unattempted step. Inspect the current state before continuing to avoid repeating an action that already took effect.

### Browser control

OmniDesk first checks for a running Chrome, Edge, or Brave profile with remote debugging enabled. Approve the browser prompt only for a profile you want OmniDesk to control. Set `OMNIDESK_BROWSER_USER_DATA` to select a specific user data directory for profile discovery. OmniDesk also checks local debugging ports 9333 and 9222.

Without a controllable session, navigation opens the URL in your default browser and reports `controlAvailable: false`. To allow OmniDesk to launch a separate signed-out browser when it cannot connect, set `OMNIDESK_ALLOW_ISOLATED_BROWSER=1` before starting the server.

### Build Windows `.exe` & Connect MCP Clients
```powershell
# Build NSIS Setup + Portable .exe
powershell -ExecutionPolicy Bypass -File .\scripts\build-exe.ps1

# Auto-configure Codex, Claude Desktop, and Google Antigravity
powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1
```

## Publishing a Release

Keep the root and desktop package versions, server version, download links, and release notes in sync. Run the tests and build, then push a matching version tag such as `v1.7.0`. The Windows release workflow publishes both executables, the installer blockmap, `latest.yml`, and `SHA256SUMS.txt` to GitHub Releases so existing Windows installs auto-detect and auto-update seamlessly on startup. Verify that `latest.yml` names `OmniDesk-MCP-Setup-1.7.0.exe`.
