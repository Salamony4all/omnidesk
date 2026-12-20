# OmniDesk MCP (v1.4.14)

OmniDesk runs a local MCP server and desktop console for Windows. Control desktop apps and browsers, switch models, run voice commands (cloud or optional local ASR), pair your phone via QR code over Wi-Fi or Tailscale, and manage screen sharing from a minimal floating capsule.

## Download for Windows 10 / 11

| Package | Best For | Download |
| --- | --- | --- |
| **Installer (NSIS)** | Recommended — tray icon, shortcuts, and auto-updates | [**`OmniDesk-MCP-Setup-1.4.14.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.4.14/OmniDesk-MCP-Setup-1.4.14.exe) |
| **Portable** | Run directly from any folder with zero install | [**`OmniDesk-MCP-Portable-1.4.14.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.4.14/OmniDesk-MCP-Portable-1.4.14.exe) |
| **All Releases** | Latest builds and release notes | [**Releases Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **Windows SmartScreen:** Personal releases are unsigned by default. On first launch, click **More info → Run anyway**.

## Updating an existing copy

For an installed copy, open **Settings → Updates & Shell → Check Updates**. Choose **Download**, wait for the download to finish, then select **Restart & Install** after active tasks finish. If you use the portable edition, close it and replace the executable with the new portable download.

## What's New in v1.4.14

- **One-Click Control From Anywhere (Built-In Cloudflare HTTPS Tunnel).** Click **Start Anywhere Tunnel** inside **Connect → Phone Remote** to open an encrypted `https://*.trycloudflare.com` tunnel over standard HTTPS (TCP 443) with zero VPN, zero phone app, and $0 cost. Works even on networks where VPN websites are blocked, automatically switches the QR code to your live HTTPS link, and exposes only the isolated Phone Remote bridge while keeping `/mcp`, API keys, and desktop settings strictly on `127.0.0.1`. Optional Tailscale VPN remains available underneath.
- **Hardened Mid-Loop Gemini Fallback, Copy Chat & Zero File Duplication.** Compacts tool history cleanly on mid-loop model fallback (eliminating `400 Function call is missing a thought_signature`), adds one-click **Copy chat**, per-message **Copy**, and error **Copy** controls, skips redundant post-click UI crawls, proactively auto-minimizes into the floating capsule on hands-on tasks, and blocks duplicate variant files (`_v2`, `_copy`, repeated `.xlsx`/`.ps1` outputs) before extra files touch disk.
- **Pro Phone Remote UI & Isolated LAN Bridge (`port 3841`).** Touch-first mobile console featuring fullscreen zoom & pan, precision trackpad cursor, quick shortcut keys, landscape split pane, dark mode, non-blocking task dispatch, and binary JPEG adaptive streaming.

## Key Features

- **Priority Control Model** — MCP hosts have first priority, followed by local chat and then voice. Passive sharing can continue during a handoff.
- **16 MCP Tools (`stdio` & HTTP)** — UI Automation compiler (`compile_ui`, `find_element`, `smart_click`), batched `run_steps`, desktop & Chrome/Edge CDP control, clipboard, shell/filesystem, `pause_for_user`, and background dev servers.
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

Keep the root and desktop package versions, server version, download links, and release notes in sync. Run the tests and build, then push a matching version tag such as `v1.4.14`. The Windows release workflow publishes both executables, the installer blockmap, and `latest.yml` to GitHub Releases so existing Windows installs auto-update seamlessly. Verify that `latest.yml` names `OmniDesk-MCP-Setup-1.4.14.exe`.
