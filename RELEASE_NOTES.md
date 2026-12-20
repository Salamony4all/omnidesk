## OmniDesk MCP v1.4.9

### Faster Windows Automation, Hardened Local Security & Hermes Preset

- **Persistent warm Windows PowerShell worker (3–5× faster desktop & MCP calls):** Instead of spawning `powershell.exe` and recompiling C# Win32/UIA bindings on every `get_desktop_state`, `compile_ui`, `smart_click`, `desktop_action`, or `winrt_ocr` call, OmniDesk now keeps a single warm STA worker over NDJSON stdio (with cached WinRT `OcrEngine`, explicit native bitmap disposal, automatic crash/timeout fallback, and 5-minute idle auto-shutdown so unattended laptops hold zero worker RAM).
- **Windows DPAPI (`safeStorage`) key vault:** Desktop mode now encrypts stored provider API keys using Electron’s OS-backed `safeStorage` (Windows DPAPI), automatically migrating existing AES-256-GCM keys and deleting the legacy `.provider-vault.key` file.
- **`/mcp` cross-origin & DNS-rebinding protection:** `POST /mcp` now blocks cross-origin browser requests and non-loopback `Host` headers in desktop mode while keeping native MCP hosts (Hermes, Codex, Claude Desktop, Antigravity) frictionless.
- **Hermes Agent preset & cleaner Provider Settings:** Added a dedicated **Hermes Agent** Streamable HTTP tab in **Connect**, and ignored placeholder `.env` tokens so **Settings → Providers** never shows fake fallback keys.

### Included from v1.4.8 / v1.4.7

- **Unified Mic / Live Voice button (AI muted by default)** across the Console composer and Floating Capsule.
- **Low-RAM & idle-safe Windows performance** (`0×0` window enumeration, adaptive backoff + idle/lock/sleep pause & RAM wipe for the Local Rolling Screen Buffer, and lazy-created/auto-destroyed Edge Glow overlay).

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.9.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.9.exe`.
