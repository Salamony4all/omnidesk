# OmniDesk MCP (v1.6.0)

OmniDesk runs a local MCP server and desktop console for Windows. Control desktop apps and browsers, switch models, run voice commands (cloud or optional local ASR), stream your live desktop to your phone in 30–60 FPS WebRTC video over Wi-Fi, Tailscale, or Cloudflare HTTPS Tunnel, and manage screen sharing from a minimal floating capsule.

## Download for Windows 10 / 11

| Package | Best For | Download |
| --- | --- | --- |
| **Installer (NSIS)** | Recommended — tray icon, shortcuts, and auto-updates | [**`OmniDesk-MCP-Setup-1.6.0.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.6.0/OmniDesk-MCP-Setup-1.6.0.exe) |
| **Portable** | Run directly from any folder with zero install | [**`OmniDesk-MCP-Portable-1.6.0.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.6.0/OmniDesk-MCP-Portable-1.6.0.exe) |
| **All Releases** | Latest builds and release notes | [**Releases Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **Windows SmartScreen:** Personal releases are unsigned by default. On first launch, click **More info → Run anyway**.

## Updating an existing copy

For an installed copy, open **Settings → Updates & Shell → Check Updates**. Choose **Download**, wait for the download to finish, then select **Restart & Install** after active tasks finish. If you use the portable edition, close it and replace the executable with the new portable download.

## What's New in v1.6.0

- **Chat-First Phone Remote with On-Demand Live Screen Toggle.** Connects in a lightweight chat-only mode by default (zero screen capture overhead until enabled). Tap **Stream Screen** anytime to open live desktop streaming alongside the chat—with full touch controls fitting above the fold in landscape and clear mobile status badges (**Chat Ready**, **Live Video**, **Live Stream**, **HTTP Fallback**).
- **30–60 FPS WebRTC Live Desktop Video + Automatic Fallback.** Uses Electron's built-in hardware-accelerated WebRTC encoder with zero extra downloads and $0 relay servers to stream smooth peer-to-peer live video straight to your phone (`Fluid` / `Balanced` / `Saver` adaptive bitrate & framerate). Automatically pauses server JPEG capture while WebRTC is live and falls back seamlessly to the WebSocket GPU `<canvas>` stream on strict firewalls.
- **Instant Bidirectional Touch, Drag & Cursor Gliding (`/api/remote/ws`).** Sub-30ms remote taps, press-and-drag gestures, trackpad cursor gliding, scrolling, typing, and hotkeys over single-use ticket-authenticated WebSockets.
- **Skydive-Style Live Screen Annotations & Guide Mode (`annotate_screen`).** Both MCP hosts and the local agent can draw temporary click-through circles, boxes, arrows, and callout badges directly on your Windows screen and synced onto Phone Remote's live video/canvas — even in Read-Only mode.

## Key Features

- **Priority Control Model** — MCP hosts have first priority, followed by local chat and then voice. Passive sharing can continue during a handoff.
- **17 MCP Tools (`stdio` & HTTP)** — UI Automation compiler (`compile_ui`, `find_element`, `smart_click`), `annotate_screen`, batched `run_steps`, desktop & Chrome/Edge CDP control, clipboard, shell/filesystem, `pause_for_user`, and background dev servers.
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
- **Local ASR (optional)** can be downloaded after install in **Settings → Live Voice** (Whisper Tiny / Base / Small) to transcribe spoken commands locally and route them through your currently selected text/agent provider.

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

Keep the root and desktop package versions, server version, download links, and release notes in sync. Run the tests and build, then push a matching version tag such as `v1.6.0`. The Windows release workflow publishes both executables, the installer blockmap, and `latest.yml` to GitHub Releases so existing Windows installs auto-update seamlessly. Verify that `latest.yml` names `OmniDesk-MCP-Setup-1.6.0.exe`.
