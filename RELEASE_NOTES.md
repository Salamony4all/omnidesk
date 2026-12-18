## What's New in OmniDesk MCP v1.3.0

- **Batched Local Execution (`run_steps`)**: Execute up to 64 sequential desktop, browser CDP, clipboard, or UI steps in a single round-trip without intermediate screenshots, halting immediately on error, safety block, or UI deviation.
- **Diff-Gated Live Screen + Non-Blocking Voice**: Stream your screen into Gemini Live at up to 1 FPS with local frame-diff gating (0 tokens sent on unchanged frames, selectable Low ~66 tok/frame or High ~258 tok/frame), sliding-window context compression, and non-blocking live tool execution while speaking.
- **Windows Safety & Smooth Input**: Overlays are excluded from screenshots (`setContentProtection`), `Ctrl+Alt+Esc` joins `Ctrl+Shift+Esc` as a global emergency stop, held modifier keys and mouse buttons release automatically on abort, and mouse drags use smooth cubic Bezier trajectories.
- **Cleaner Chat Composer & RTL Support**: Removed the toolbar bullet icon, enabled `Alt+Enter` (alongside `Shift+Enter`) for new lines, and added automatic Right-to-Left (RTL) support for Arabic, Hebrew, Persian, Urdu, and other RTL languages.

### Downloads
- **Windows Installer (`OmniDesk-MCP-Setup-1.3.0.exe`)** — Recommended (Start Menu, system tray, and automatic updates).
- **Windows Portable (`OmniDesk-MCP-Portable-1.3.0.exe`)** — Run directly from any folder with no install.
