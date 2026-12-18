## OmniDesk MCP v1.4.3

### Voice control & optional Local ASR

- **Wired Live Voice tool execution:** Spoken commands in Gemini Live Voice now properly execute desktop and browser actions (`desktop_action`, `run_steps`, `browser_open_url`, `launch_app`, `smart_click`) with consistent parameter validation and normalized results.
- **Mute AI voice output:** Toggle **AI voice / AI muted** in the console or floating capsule to silence the model's spoken replies while keeping microphone listening and desktop control active.
- **Optional post-install Local ASR:** Download an offline Whisper model (`whisper-tiny`, `whisper-base`, or `whisper-small`) on demand in **Settings → Live Voice** to transcribe spoken commands locally and run them with any configured provider—without bloating the base Windows installer.

### Capsule & UI polish

- **Active safety policy dropdown in the capsule:** Switch between **Full access**, **Confirm risky**, and **Read only** directly inside both the web capsule and the always-on-top desktop floating capsule.
- **Smoother small/big capsule & console transitions:** Replaced abrupt snapping and polling delays with smooth cubic ease-out window resizing, soft control fade transitions, deterministic hover collapse, and cleaner Console ↔ Capsule animations.
- **Subtle active-only glow:** Refined the screen edge and capsule aura so a very subtle glow appears only while OmniDesk is actively working and fades out cleanly when idle.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.3.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.3.exe`.
