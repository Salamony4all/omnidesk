## OmniDesk MCP v1.4.13

### Hardened Gemini Fallback, One-Click Copy Chats & Direct Tailscale Windows Installer

- **Hardened Mid-Loop Gemini Fallback & `thought_signature` Recovery:** Switching models mid-task (e.g. `gemini-2.5-flash -> gemini-3.5-flash-lite`) now compacts prior tool calls and results into a clean structured handoff summary (preserving already-created file paths and the latest screenshot) instead of forwarding unsigned `function_call` turns that triggered `400 Function call is missing a thought_signature`. Also adds automatic self-healing retry if any model returns a `thought_signature` error mid-loop, blocks variant duplicate filenames (`_v2`, `_copy`, `_2`) immediately after a file succeeds, and gives immediate PowerShell syntax & existing-file reminders on failed `run_command` steps.
- **One-Click Copy Chat, Messages & Errors:** Added a **Copy chat** button in the session bar to copy the full formatted conversation transcript (including prompts, step results, failed commands, and stderr), a **Copy** button on every individual message, and a **Copy** button on failed step error banners with Electron-safe clipboard fallback.
- **One-Click Official Tailscale Windows Installer & Auto-Detection:** Clicking **Install on Windows** inside **Connect → Phone Remote** now downloads the official signed `tailscale-setup-latest.exe` directly from `pkgs.tailscale.com`, validates the Windows executable, launches it with a proper Windows UAC prompt (replacing hidden `winget` calls), and automatically polls until Tailscale connects.
- **Faster Computer Use Loop & Pro Phone Remote UI:** Lightweight post-click screenshots, proactive auto-minimize before initial capture, fullscreen zoom/pan, precision cursor, quick shortcut keys, landscape split pane, dark mode, and binary adaptive streaming.

### Included from v1.4.11 / v1.4.10

- **Smart Vision Delta** frame deduplication across multi-step Gemini, Claude, OpenAI, and OpenRouter runs with live session savings under **Settings → Automation & Safety**.
- **Isolated LAN Bridge (`port 3841`)** keeping `/mcp`, provider API keys, and admin settings strictly on `127.0.0.1:3840`.
- **Live step progress trail**, inline error/`stderr` details, one-click **Retry / Continue**, Gemini `TypeError: unusable` fix, and UTF-16LE PowerShell `-EncodedCommand`.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.13.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.13.exe`.
