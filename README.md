# OmniDesk MCP (v1.2.2)

Local-first, **text-first (with optional opt-in voice)** Windows 11 Computer Use & Browser Control MCP Server + Desktop Console, packaged with an isolated Electron `.exe` installer, system tray shell, click-through screen-edge glow overlay, floating status capsule with live model quick-switcher, and GitHub Releases auto-updater wired to `https://github.com/Salamony4all/omnidesk.git`.

## Download for Windows 10 / 11

| Package | Best For | Direct Download |
| --- | --- | --- |
| **Windows Installer (NSIS)** | Recommended — installs Start Menu/Desktop shortcuts, system tray, and automatic in-app updates | [**Download `OmniDesk-MCP-Setup-1.2.2.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.2.2/OmniDesk-MCP-Setup-1.2.2.exe) |
| **Windows Portable** | Run immediately from any folder with zero installation | [**Download `OmniDesk-MCP-Portable-1.2.2.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v1.2.2/OmniDesk-MCP-Portable-1.2.2.exe) |
| **All Releases** | Always grab the newest version & release notes | [**Latest Release Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **First-Launch Note (Windows SmartScreen):** Because personal GitHub Releases are unsigned by default, Windows Defender SmartScreen may prompt on first run—click **More info → Run anyway** to continue. To pin the OmniDesk icon beside the Windows clock permanently, drag it out of the system tray overflow (`^`) onto your taskbar once.

## Priority Model

1. **Priority 1 (Highest) — External MCP Hosts**: Any connected MCP host (ChatGPT / Codex Desktop, Claude Desktop, Google Antigravity IDE/CLI, or any standard MCP client via `stdio` or `Streamable HTTP`) automatically acquires exclusive desktop, dev-server, and Chrome CDP control, pausing lower-priority local chat turns and auto-muting any active Live Voice session unless you click **Force Pause Host**.
2. **Priority 2 (Default Local Interaction) — Text Control Console**: Always active on launch with free-form natural language chat, automatic live screen observation when chatting, native tool calling, and zero background microphone streaming.
3. **Priority 3 (Opt-In) — Optional Voice**:
   - **Push-to-Talk (PTT)**: Dictates directly into the text composer with zero continuous streaming.
   - **Live Voice**: Explicit opt-in Gemini Live WebSocket session (`gemini-4-live` / `gemini-3.8-live`) with an auto-idle silence disconnect timer (default `60s`), visible `LIVE MIC ON` indicator, and automatic yield to Priority 1 MCP hosts.

## v1.2.0 Dynamic API Key Manager, Live Model Verification & Quick-Switcher

- **6-Provider Card Grid (`src/components/ProviderSettings.tsx`)**:
  - Color-coded monogram provider cards for **Google AI (`AI`)**, **Anthropic Claude (`CL`)**, **Local LLM / Ollama (`LL`)**, **OpenRouter (`OR`)**, **NVIDIA NIM (`NV`)**, and **OpenAI / Custom (`OA`)**.
  - **Google AI Dual-Tier Keys**: Dedicated **Free Tier API Key** and **Billed Tier API Key** slots with masked previews (`AIza...PSPA`), inline **Change / Test / Clear**, and **Active Tier Preference** (`Free Tier Key`, `Billed Tier Key`, or `Auto-Fallback (Free -> Billed on 429)`).
  - Encrypted server-side persistence to `%APPDATA%\OmniDesk MCP\providers.json` (AES-256-GCM, `0600` permissions) with `.env` fallback; raw API keys are never returned to the browser or connected MCP hosts.
- **Live Key Verification & Dynamic Model Discovery (`server/api/providers.ts`)**:
  - Server-side `POST /api/providers/test` and `GET /api/providers/models` endpoints validate keys against real provider APIs, measure latency (`ms`), and fetch live models with capability tags (`Vision`, `Live`, `Free`, `Gemma`, `Reasoning`, `Local`), with SSRF and DNS-rebinding validation on custom endpoints.
- **Instant Mirroring & Same-Origin Floating Capsule Quick-Switcher**:
  - Shared `ProviderContext` synced over SSE keeps Settings, the **Header Quick-Model Dropdown**, and the always-on-top **Floating Status Capsule** (`http://127.0.0.1:<port>/capsule-overlay`) synchronized in real time.
  - Click the Floating Capsule's model chip to hot-swap providers, Google AI tiers, live models, and `Direct MCP` vs `Delegated Worker` mode on the fly without restarting the MCP server or interrupting Priority 1 host tasks.

## v1.1.0 High-Precision Automation & Safety

- **Cheapest-First Observation Ladder & Stable Element Compiler (`server/drivers/ui-compiler.ts`)**:
  1. Windows UI Automation tree (`read_tree`) with roles, names, and bounding boxes.
  2. WebView2 / Electron / Chromium detection (`detect_webview`) recommending Chrome CDP routing.
  3. Built-in Windows WinRT OCR (`Windows.Media.Ocr` via PowerShell — zero native C++ packages) when the accessibility tree is sparse.
  4. Screenshot capture strictly as the last resort, plus a **NO_VISION** toggle in Settings and `OMNIDESK_DISABLE_VISION=1` env flag returning `VISION_DISABLED`.
  - Exposes `compile_ui(window_title?)`, `find_element(query)`, and `smart_click(label)` using stable `{ element_id: "el_01", snapshot_id }` references.
- **Reactive Post-Action Verification (`expect` → `DEVIATION`)**:
  - `desktop_action`, `browser_cdp_control`, and `smart_click` accept an optional `expect` object (`title_contains`, `element_visible`, `text_present`, or `url_contains`), run the cheapest verification signal first, and return `{ verified: false, status: "DEVIATION", observed }` when the UI did not obey.
- **1-Second Human-Idle Yield & `pause_for_user` Handoff**:
  - Foreground mouse/keyboard actions check Windows `user32.dll` `GetLastInputInfo` and wait until the human has been idle for `>= 1000ms`, auto-resuming once idle again (background CDP/UIA calls do not wait).
  - `pause_for_user(message, choices?, input_placeholder?, done_when?)` blocks all other automation until the human responds, clicks Resume, or `done_when` is satisfied, with self-click protection on the pause card and pill.
- **Floating Always-on-Top Status Pill & Screen-Edge State Indicators (`desktop/overlay.ts` + Sandbox Preview)**:
  - Click-through frameless edge glow (**Amber outline** = background, **Amber glow** = foreground input, **Blue glow** = `pause_for_user`) plus a compact always-on-top Floating Pill with Pause/Resume, Stop, Quick Model Switcher, and **double-click = persisted Hard Stop** across restarts.
- **Hard-Coded OS Safety & Prompt-Injection Wrapping (`server/core/safety.ts`)**:
  - Unconditional `IsPassword=true` → `[REDACTED_PASSWORD]` redaction, hard-blocked `Win+L` and `Ctrl+Alt+Del`, AI Assistant Window Guard (refuses typing into ChatGPT, Claude, Antigravity, or OmniDesk unless explicitly targeted and focused), and `<untrusted_screen_data>...</untrusted_screen_data>` wrapping on screen/OCR/title/clipboard text.

## Architecture

- `server/core/arbiter.ts` — Priority 1/2/3 execution lock, 1s human-idle yield, `pause_for_user` roadblock handoff, persisted Hard Stop, safety policies (`full`, `confirm_risky`, `read_only`), and confirmation queue.
- `server/core/provider-store.ts` & `server/api/providers.ts` — Encrypted multi-provider API key storage, dual-tier Google AI Auto-Fallback (`Free -> Billed` on 429), SSRF-hardened provider testing, and live model discovery.
- `server/core/safety.ts` — Unconditional OS safety guards and `<untrusted_screen_data>` prompt-injection wrapper.
- `server/core/env-sanitizer.ts` — Strips `ELECTRON_RUN_AS_NODE`, `ELECTRON_NO_ATTACH_CONSOLE`, and `ELECTRON_FORCE_IS_PACKAGED` before spawning external Windows apps or shells.
- `server/mcp/` — Dual-transport `@modelcontextprotocol/sdk` server exposing **15 MCP tools** (`compile_ui`, `find_element`, `smart_click`, `get_desktop_state`, `desktop_action`, `pause_for_user`, `start_background_server`, `stop_background_server`, `browser_cdp_control`, `delegate_desktop_task`, `delegate_browser_task`, `abort_active_task`, `run_command`, `clipboard_control`, `file_system`) over both `stdio` (`npm run mcp:stdio` / `omnidesk-mcp.cmd`) and `Streamable HTTP` (`POST http://127.0.0.1:3840/mcp`).
- `server/drivers/` — Full Windows 10/11 control via Electron native providers (multi-monitor `desktopCapturer`, in-process `clipboard`, safe argument-aware `launch_app`), Win32 `SendInput` Unicode + `EnumWindows` + `middle_click` + vertical/horizontal scroll (`desktop-action.ps1`), UI Automation & WinRT OCR, stable UI compiler, detached background server manager, isolated-profile Chrome/Edge CDP controller, and local shell/filesystem tools.
- `server/agent/worker-brain.ts` — Multi-provider worker brain supporting Google AI (dual-tier), Anthropic Claude, Local Ollama, OpenRouter, NVIDIA NIM, and OpenAI / Custom HTTPS endpoints with multi-step tool execution and post-action screenshots.
- `desktop/` — Isolated Electron wrapper (`NodeNext` TypeScript), Windows System Tray, click-through edge glow & same-origin floating capsule (`overlay.ts` + `pill-preload.ts` + `desktop-helpers.ts`), zero-Node `bin/omnidesk-mcp.cmd` stdio shim, `electron-builder.yml` (NSIS + Portable `.exe`), and `electron-updater` GitHub Releases auto-updater.

## Quick Start (Development)

```bash
npm install
npm test
npm run dev
```

- Web Console & Streamable HTTP MCP: `http://127.0.0.1:3000` (dev) or `http://127.0.0.1:3840` (Windows desktop `.exe`).
- Local `stdio` MCP Server: `npm run mcp:stdio`

## Windows 11 `.exe` Build & One-Click Client Setup

Build both the NSIS Setup installer and Portable `.exe` locally on Windows 11:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-exe.ps1
```

Auto-configure ChatGPT/Codex Desktop (`%USERPROFILE%\.codex\config.toml`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`), and Google Antigravity (`%USERPROFILE%\.gemini\config\mcp_config.json`):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1
```

## Automated GitHub Releases

Push a semantic version tag (`v1.2.0`, etc.) or manually run **Release Windows Installer (.exe)** in GitHub Actions on `https://github.com/Salamony4all/omnidesk.git` to build on `windows-latest` and publish `OmniDesk-MCP-Setup-*.exe`, `OmniDesk-MCP-Portable-*.exe`, `.blockmap`, and `latest.yml` for in-place `electron-updater` upgrades.

> **Code Signing Note**: `desktop/electron-builder.yml` sets `verifyUpdateCodeSignature: false` by default so unsigned personal GitHub Releases install cleanly. Flip it to `true` once an Authenticode certificate (`CSC_LINK` / `CSC_KEY_PASSWORD`) is configured.
