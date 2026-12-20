## OmniDesk MCP v1.4.8

### Unified Mic / Live Voice (AI Muted by Default)

- **One clean Voice button:** Merged the redundant desktop browser-dictation mic icon (which failed with `Voice recognition stopped (network)` in Electron) into the unified **Mic / Live Voice** button across the Console composer and Floating Capsule. It starts Gemini Live Voice directly (or Local Whisper ASR if enabled in Settings → Voice).
- **AI voice output muted by default:** Live Voice sessions now start silently with **AI muted** enabled so OmniDesk listens, shows live transcripts, and executes desktop/browser tools without talking over your speakers. Click **AI muted** in the top bar (or unmute beside the mic) whenever you want spoken replies.

### Included from v1.4.7

- **Low-RAM & idle-safe Windows performance:** Split Electron screen capture from zero-bitmap (`0×0`) window title listing, added adaptive backoff (`3s → 6s → 10s`) plus automatic idle/lock/sleep pause and RAM wipe for the Local Rolling Screen Buffer, and made the full-screen Edge Glow overlay lazy-created and auto-destroyed after 20s idle.
- **Prioritized Google Free-tier model selection & automatic multi-model fallback** with per-model cooldowns and fast thinking tuning.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.8.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.8.exe`.
