## OmniDesk MCP v1.4.10

### Gemini HTTP Reliability & Windows PowerShell / Excel Automation Fixes

- **Fixed `Unexpected HTTP client error: TypeError: unusable` on Gemini models:** Disabled `@google/genai`'s internal `request.clone()` retry loop on `interactions.create` (which could fail in Node/Electron `undici` when retrying POST requests and stall fallback for 25–30s), and added automatic fresh-client retry plus prioritized model fallback on transient HTTP client errors.
- **Reliable Windows PowerShell `run_command` execution (`-EncodedCommand`):** Switched Windows PowerShell commands from `-Command` to UTF-16LE Base64 `-EncodedCommand` (with automatic UTF-8 BOM temporary `.ps1` `-File` execution for scripts over 24 KB), eliminating exit-code-1 failures caused by Windows CLI quote, newline, `$` variable, and Unicode/Arabic escaping.
- **Actionable command error summaries & Office/Excel guidance:** Failing `run_command` steps now surface the `stderr` error message directly in step summaries and loop-guard warnings, warn earlier after 2 consecutive shell failures, and guide Windows Excel/Word tasks to use native PowerShell Excel COM (`Visible = $true`) instead of guessing missing Python packages.

### Included from v1.4.9 / v1.4.8

- **Warm persistent Windows PowerShell STA worker** (3–5× faster MCP & desktop calls, 5-minute idle auto-shutdown).
- **Windows DPAPI (`safeStorage`) key vault**, `/mcp` cross-origin & DNS-rebinding hardening, and **Hermes Agent** Streamable HTTP preset.
- **Unified Mic / Live Voice button (AI muted by default)** and low-RAM idle-safe Windows performance fixes.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.10.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.10.exe`.
