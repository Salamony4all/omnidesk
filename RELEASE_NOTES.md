## OmniDesk MCP v1.4.11

### QR Phone Remote Control & Smart Vision Delta Cost Optimization

- **QR Phone Remote Control (Local Wi-Fi & Tailscale · $0 Cloud Relay):** Open **Connect → Phone Remote** and enable the opt-in local bridge to display a crisp, scannable QR code plus a 6-digit backup code. Pair your phone in seconds to view your PC's live screen with **Tap-to-Click**, scroll, and keyboard typing, send autonomous AI tasks, approve **Confirm Risky** or handoff prompts, and hit **Emergency Stop** from anywhere on your Wi-Fi or Tailscale network.
- **Security-Isolated Local Architecture:** In desktop mode, Phone Remote runs on an isolated LAN bridge (`port 3841`) serving only scoped `/remote` and `/api/remote/*` endpoints — keeping `/mcp`, provider API keys, and admin settings strictly on `127.0.0.1:3840`. Pairing codes are single-use (5-minute expiry, per-IP rate-limited), Bearer session tokens stay in browser memory only and are verified in constant time, SSE uses single-use 15-second tickets, and you can revoke any phone or disable the bridge with one click.
- **Focused Step-by-Step Computer Use, Auto-Minimize Handoff & Zero File Duplication:** OmniDesk now prioritizes direct Computer Use step by step (deferring speculative multi-tool bursts so each action is verified on screen before the next), automatically minimizes the console window into its floating capsule and yields OS focus as soon as a desktop workflow begins, and blocks duplicate file regeneration (`_v2`, `_copy`, repeated `.xlsx`/`.ps1` outputs) before extra files can be written to disk.
- **Smart Vision Delta (Frame Deduplication & Fast Capture Cache):** Across multi-step Gemini, Claude, OpenAI, and OpenRouter runs, OmniDesk now hashes consecutive desktop screenshots and skips re-uploading identical frames — reducing vision token costs and accelerating shell, file, and Office automation. Includes live session savings tracking under **Settings → Automation & Safety**, a 350ms frame reuse cache, and `304 Not Modified` zero-byte live screen polling for Phone Remote.

### Included from v1.4.10 / v1.4.9

- **Live step progress trail**, inline error/`stderr` details, and one-click **Retry / Continue differently** buttons.
- **Fixed Gemini `TypeError: unusable` HTTP client crashes** with clean fresh-client retry and prioritized fallback.
- **UTF-16LE PowerShell `-EncodedCommand`** execution, warm persistent Windows STA worker, DPAPI key encryption, and Hermes Agent preset.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.11.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.11.exe`.
