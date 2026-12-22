## OmniDesk MCP v1.7.0

### Automatic Startup Update Detection, 1-Click Remote Revive, Hardened Control Safeguards & System Doctor

- **Automatic Startup Update Detection & In-Console Update Banner:** OmniDesk now checks GitHub Releases automatically shortly after startup (plus periodically every 4 hours and on OS wake/resume when stale), with a toggle in **Settings → Updates & Shell → Check for Updates Automatically on Startup** (enabled by default). When a new release is detected or downloaded, a dismissible banner appears right inside the Console and the Windows System Tray menu/tooltip updates with 1-click **Download** or **Restart & Install**—respecting active MCP host tasks and preserving all settings and API keys in `%APPDATA%\OmniDesk MCP\`.
- **1-Click Phone Remote Connection Revive & Reconnect Codes:** Revive the phone-to-PC bridge in one click even when the PC screen is locked or sleeping, surface live PC lock/sleep telemetry on the phone, and show a 6-digit session reconnect code whenever re-pairing is needed.
- **Double-`Esc` Hard Stop, 300ms Calm Pre-Click Guard & Physical Takeover:** Press `Esc` twice quickly from the Console or Floating Capsule to trigger an instant Hard Stop, pause 300ms before desktop clicks so you can intervene naturally, and automatically yield control whenever you move the physical mouse or type.
- **`Guide` & `Dry Run` Safety Modes + Screenshot-Excluded HUD & Self-Click Proof Confirm Cards:** Run OmniDesk in **Guide** mode (visual screen annotations without clicking) or **Dry Run** mode (simulates actions safely without mutating the desktop). The floating HUD and active Confirm Cards are excluded from OS screen capture and guarded against synthetic self-clicks.
- **1-Click Non-Destructive MCP Host Auto-Install & System Doctor:** Automatically install OmniDesk into Claude Desktop, Codex, Cursor, Windsurf, and Antigravity configs with timestamped backups (never overwriting unrelated servers), and run **System Doctor** in **Connect & Doctor** to inspect runtime, providers, capture, safety guards, and remote bridge health.
- **Optional Fast Verifier Model, Secret-Redacted Session Memory & `SHA256SUMS.txt`:** Route lightweight post-action verification to a fast model, automatically redact credentials from rolling session summaries, and verify downloaded Windows executables against published `SHA256SUMS.txt` release checksums.

### Included from v1.6.0

- **Chat-First Phone Remote & 30–60 FPS WebRTC Live Desktop Video:** Lightweight chat-only pairing by default with on-demand hardware-accelerated WebRTC live screen streaming (`Fluid` / `Balanced` / `Saver`) and automatic WebSocket GPU `<canvas>` fallback.
- **Instant Bidirectional Touch, Drag-and-Drop & Cursor Gliding (`/api/remote/ws`)** plus **Skydive-Style Live Screen Annotations (`annotate_screen`)**.

### Update on Windows

**Installed edition (Auto-Update)** — OmniDesk automatically detects new releases on startup and displays an **Update available** banner in the Console (and in the Windows System Tray menu). Click **Download Update**, wait for download completion, then click **Restart & Install**—or check manually anytime in **Settings → Updates & Shell → Check Updates**. All settings, encrypted provider keys, and sessions in `%APPDATA%\OmniDesk MCP\` are preserved across updates. For a manual installation, download `OmniDesk-MCP-Setup-1.7.0.exe`.

**Portable edition** — Startup update detection notifies you when a new release is available. Close the running copy and replace it with `OmniDesk-MCP-Portable-1.7.0.exe`.

**Verify checksums** — Compare SHA-256 hashes against `SHA256SUMS.txt` attached to this release.
