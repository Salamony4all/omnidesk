# OmniDesk MCP (v1.4.6)

OmniDesk runs a local MCP server and desktop console for Windows. Control desktop apps and browsers, switch models, run voice commands (cloud or optional local ASR), and manage screen sharing from a minimal floating capsule.

## Download for Windows 10 / 11

| Package | Best For | Download |
| --- | --- | --- |
| **Installer (NSIS)** | Recommended — tray icon, shortcuts, and auto-updates | [**`OmniDesk-MCP-Setup-1.4.6.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.4.6/OmniDesk-MCP-Setup-1.4.6.exe) |
| **Portable** | Run directly from any folder with zero install | [**`OmniDesk-MCP-Portable-1.4.6.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.4.6/OmniDesk-MCP-Portable-1.4.6.exe) |
| **All Releases** | Latest builds and release notes | [**Releases Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **Windows SmartScreen:** Personal releases are unsigned by default. On first launch, click **More info → Run anyway**.

## Updating an existing copy

For an installed copy, open **Settings → Updates & Shell → Check Updates**. Choose **Download**, wait for the download to finish, then select **Restart & Install** after active tasks finish. If you use the portable edition, close it and replace the executable with the new portable download.

## What's New in v1.4.6

- **Prioritized Google free-tier model selection & automatic fallback.** Under a Free Google AI key, OmniDesk prioritizes high-limit fast models first (`gemini-3.5-flash-lite`, `gemini-2.5-flash-lite`, `gemini-helium`, `gemini-3.5-flash`, `gemini-2.5-flash`, `gemini-3.8-flash`, `gemini-4-hydrogen`) and automatically falls back down the chain on `429` limits, `503` high demand, or slow timeouts all the way to strictly limited Pro/flagship models (`gemini-2.5-pro`, `gemini-3.1-pro-preview`, `gemini-4-neon`, `gemini-4-argon`, `gemini-4-carbon`) at the end, with short per-model cooldowns.
- **Opt-in Local Rolling Screen Buffer (RAM-only · 0 idle tokens).** Enable under **Settings → Automation & Safety** (with one-click screen-capture permission verification) to watch changed frames locally in RAM (max 4 keyframes, 45s TTL, never written to disk, zero API tokens while idle) for instant capture latency and temporal recall when you ask *"what just happened?"*.
- **Gemini Computer Use `image/png` fix.** Native Computer Use models (`gemini-3.5-flash-lite`, `gemini-4-*`, `gemini-3.8-flash`, and `computer-use-preview`) now receive fast in-memory `image/png` post-action screenshots with PNG-safe multi-step pruning (eliminating HTTP `400` image MIME rejections on step 2+), while keeping fast JPEG for normal chat and Live Screen.
- **Unobtrusive active throbber capsule.** While OmniDesk is executing actions, the floating capsule stays as a compact top-center loading throbber streaming the current live step (with refined glowing screen edges) and smoothly expands on mouse hover without auto-popping large drawers over your apps.
- **Wired Live Voice + AI voice mute & optional Local ASR.** Spoken commands execute desktop and browser tools directly, AI spoken replies can be muted independently, safety policy can be switched right inside the capsule, and offline Whisper models can be downloaded optionally after install under **Settings → Live Voice**.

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

Keep the root and desktop package versions, server version, download links, and release notes in sync. Run the tests and build, then push a matching version tag such as `v1.4.6`. The Windows release workflow publishes both executables, the installer blockmap, and `latest.yml` to GitHub Releases so existing Windows installs auto-update seamlessly. Verify that `latest.yml` names `OmniDesk-MCP-Setup-1.4.6.exe`.
