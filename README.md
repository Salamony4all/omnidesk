# OmniDesk MCP (v1.3.0)

Local-first Windows 11 Computer Use & Browser Control MCP Server + Desktop Console, with a floating status capsule, live multi-provider model switcher, diff-gated Live Screen voice control, and automatic GitHub updates.

## Download for Windows 10 / 11

| Package | Best For | Download |
| --- | --- | --- |
| **Installer (NSIS)** | Recommended — tray icon, shortcuts, and auto-updates | [**`OmniDesk-MCP-Setup-1.3.0.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.3.0/OmniDesk-MCP-Setup-1.3.0.exe) |
| **Portable** | Run directly from any folder with zero install | [**`OmniDesk-MCP-Portable-1.3.0.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.3.0/OmniDesk-MCP-Portable-1.3.0.exe) |
| **All Releases** | Latest builds and release notes | [**Releases Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **Windows SmartScreen:** Personal releases are unsigned by default. On first launch, click **More info → Run anyway**.

## What's New in v1.3.0

- **Batched Local Execution (`run_steps`)** — Run up to 64 sequential desktop, browser, clipboard, or UI actions in a single round-trip with instant halt on error or UI deviation.
- **Diff-Gated Live Screen & Voice** — Stream changed screen frames into Gemini Live at up to 1 FPS (0 tokens on static frames, Low ~66 / High ~258 tok/frame) with non-blocking tool execution while you speak.
- **Safety & Input Hardening** — Overlays excluded from captures, `Ctrl+Shift+Esc` and `Ctrl+Alt+Esc` global emergency stops, automatic modifier-key release on abort, and smooth cubic Bezier mouse drags.
- **Composer & RTL Support** — `Alt+Enter` / `Shift+Enter` for new lines and automatic Right-to-Left (RTL) support for Arabic, Hebrew, Persian, Urdu, and other RTL scripts.

## Key Features

- **Priority Control Model** — Connected MCP hosts (Claude Desktop, Codex/ChatGPT, Google Antigravity) hold Priority 1 control; local Text Console is Priority 2; optional Voice + Live Screen is Priority 3 and yields automatically.
- **16 MCP Tools (`stdio` & HTTP)** — UI Automation compiler (`compile_ui`, `find_element`, `smart_click`), batched `run_steps`, desktop & Chrome/Edge CDP control, clipboard, shell/filesystem, `pause_for_user`, and background dev servers.
- **Multi-Provider Keys & Live Switcher** — Encrypted local keys for Google AI (Free/Billed auto-fallback), Anthropic, Ollama, OpenRouter, NVIDIA NIM, and OpenAI-compatible endpoints, mirrored live across Settings, Header, and Floating Capsule.
- **Built-in Safeguards** — Cheapest-first observation (UIA → WinRT OCR → optional screenshot), `NO_VISION` privacy mode, 1s human-idle yield, password redaction, and `Win+L` / `Ctrl+Alt+Del` hard blocks.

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

### Live controls and handoffs

The console and floating capsule show who has control, the current safety policy, and the state of screen sharing and voice. Both live features use a Google AI key. Starting **Screen** alone sends changed frames to Gemini without opening the microphone, playing audio, or accepting live tool calls.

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

Push a version tag matching `package.json` and `desktop/package.json` (for example `v1.3.0`) or trigger **Release Windows Installer (.exe)** manually in GitHub Actions. The workflow builds the installers, publishes them to GitHub Releases, and attaches `RELEASE_NOTES.md` automatically.
