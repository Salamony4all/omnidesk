## OmniDesk MCP v1.4.11

### QR Phone Remote Control & Smart Vision Delta Cost Optimization

- **QR Phone Remote Control (Local Wi-Fi & Tailscale · $0 Cloud Relay):** Open **Connect → Phone Remote** and enable the opt-in local bridge to display a crisp, scannable QR code plus a 6-digit backup code with instant SSE paired-device sync. Pair your phone in seconds to control your PC with **Fullscreen Zoom & Pan**, **Precision Trackpad Cursor**, quick shortcut keys (`Esc`, `⌫`, `Tab`, `Alt+Tab`, `Undo`, `Save`, `Win`), responsive portrait/landscape split views, dark mode, non-blocking task dispatch, mobile approvals, and **Emergency Stop**.
- **Security-Isolated Local Architecture:** In desktop mode, Phone Remote runs on an isolated LAN bridge (`port 3841`) serving only scoped `/remote` and `/api/remote/*` endpoints — keeping `/mcp`, provider API keys, and admin settings strictly on `127.0.0.1:3840`. Pairing codes are single-use (5-minute expiry, per-IP rate-limited), Bearer session tokens stay strictly tab-scoped and verified in constant time, SSE uses single-use 15-second tickets with automatic wake-up resync, and you can revoke any phone or disable the bridge with one click.
- **Focused Step-by-Step Computer Use, Proactive Auto-Minimize & Zero File Duplication:** OmniDesk prioritizes direct Computer Use step by step (deferring speculative multi-tool bursts so each action is verified on screen before the next), minimizes the console window into its floating capsule before the initial desktop capture on hands-on tasks, skips redundant UIA crawls after raw clicks/keystrokes for faster steps, and blocks duplicate file regeneration (`_v2`, `_copy`, repeated `.xlsx`/`.ps1` outputs) before extra files can be written to disk.
- **Smart Vision Delta & Binary Adaptive Screen Streaming:** Across multi-step Gemini, Claude, OpenAI, and OpenRouter runs, OmniDesk hashes consecutive desktop screenshots and skips re-uploading identical frames — reducing vision token costs with live savings stats under **Settings → Automation & Safety**. Phone Remote streams raw binary JPEG frames with `304 Not Modified` zero-byte skips, 450ms capture reuse, adaptive active/idle polling, and automatic pause when the phone tab is backgrounded.

### Included from v1.4.10 / v1.4.9

- **Live step progress trail**, inline error/`stderr` details, and one-click **Retry / Continue differently** buttons.
- **Fixed Gemini `TypeError: unusable` HTTP client crashes** with clean fresh-client retry and prioritized fallback.
- **UTF-16LE PowerShell `-EncodedCommand`** execution, warm persistent Windows STA worker, DPAPI key encryption, and Hermes Agent preset.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.11.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.11.exe`.
