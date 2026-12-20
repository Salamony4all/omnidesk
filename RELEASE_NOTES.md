## OmniDesk MCP v1.4.7

### Low-RAM & Idle-Safe Desktop Performance

- **Eliminated per-window DWM bitmap RAM spikes:** Split Electron `desktopCapturer` screen capture from `0×0` zero-bitmap window title enumeration so Windows no longer renders full-resolution bitmaps for every open desktop window during capture.
- **Adaptive idle & lock-screen backoff for Local Rolling Screen Buffer:** Background RAM sampling now uses lightweight 768px capture, backs off automatically on static screens (`3s → 6s → 10s`), pauses completely (`0 captures`) whenever you step away (`≥90s` system idle), and wipes RAM + pauses immediately on Windows lock screen or sleep.
- **Lazy full-screen Edge Glow overlay:** The full-screen transparent Edge Glow Chromium window is now created only while OmniDesk is actively running or animating the AI pointer, and automatically destroyed after 20 seconds of idle to free GPU/RAM surfaces.

### Included from v1.4.6

- **Prioritized Google Free-tier model selection & automatic multi-model fallback** with per-model cooldowns and fast thinking tuning (`minimal`/`low`).
- **Opt-in Local Rolling Screen Buffer (RAM-Only · 0 Idle Tokens)** with one-click **Verify Screen Permission** under **Settings → Automation & Safety**.
- **Gemini Computer Use `image/png` protocol fix** and PNG-safe multi-step pruning.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.7.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.7.exe`.
