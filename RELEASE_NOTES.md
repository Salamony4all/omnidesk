## OmniDesk MCP v1.4.13

### Direct Tailscale Windows Installer, Faster Computer Use Loop & Pro Phone Remote UI

- **One-Click Official Tailscale Windows Installer & Auto-Detection:** Clicking **Install on Windows** inside **Connect → Phone Remote** now downloads the official signed `tailscale-setup-latest.exe` directly from `pkgs.tailscale.com`, validates the Windows executable, launches it with a proper Windows UAC prompt (replacing hidden `winget` calls that could fail without elevation), and automatically polls until Tailscale connects.
- **Faster Computer Use Execution Loop & Proactive Auto-Minimize:** Skips redundant post-click UI Automation tree crawls so every click, scroll, and keystroke runs dramatically faster. Hands-on desktop workflows proactively minimize OmniDesk into its floating capsule *before* capturing the initial screenshot, defer speculative multi-tool bursts to execute strictly one verified step per turn, and block duplicate file regeneration (`_v2`, `_copy`, repeated `.xlsx`/`.ps1` files) before extra copies touch disk.
- **Pro Mobile Phone Remote UI & Binary Adaptive Streaming:** Upgraded `/remote` with **Fullscreen Zoom & Pan**, **Precision Trackpad Cursor**, quick shortcut keys (`Esc`, `Bksp`, `Tab`, `Alt+Tab`, `Undo`, `Save`, `Win`), portrait focus switcher (`Split | Screen | Chat`), responsive landscape 2-column split view, OS/manual dark mode, 44px touch targets, non-zooming 16px inputs, tab-scoped session recovery, non-blocking `202` task dispatch, live paired-device SSE sync, and raw binary JPEG streaming with `304` zero-byte skips and background pause.

### Included from v1.4.11 / v1.4.10

- **Smart Vision Delta** frame deduplication across multi-step Gemini, Claude, OpenAI, and OpenRouter runs with live session savings under **Settings → Automation & Safety**.
- **Isolated LAN Bridge (`port 3841`)** keeping `/mcp`, provider API keys, and admin settings strictly on `127.0.0.1:3840`.
- **Live step progress trail**, inline error/`stderr` details, one-click **Retry / Continue**, Gemini `TypeError: unusable` fix, and UTF-16LE PowerShell `-EncodedCommand`.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.13.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.13.exe`.
