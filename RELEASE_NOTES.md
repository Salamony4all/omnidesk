## OmniDesk MCP v1.4.2

- Fix: floating capsule no longer stays visible while the console is open.

- Safety policy dropdown (incl. Full access) in the console and capsule.
- Blue glowing full-screen overlay; capsule now starts top-center and hides while the console is open.

**Live Screen now works independently of Live Voice.** Share your screen without microphone input, audio playback, or live tool execution. Screen sharing still sends changed frames to Gemini and requires a Google AI key.

### Control and handoffs

- See who has control, which safety policy applies, and whether screen sharing and voice are on in the console and floating capsule.
- Keep sharing in view-only mode when an MCP host takes control. Audio stops immediately and stays off until you restart voice.
- Read one transcript entry per speaker turn. Missing credentials now lead directly to provider settings.

### Browser and automation

- Reuse an approved browser connection and protect existing tabs from unintended navigation. Opening a URL without a controllable browser now reports that page control is unavailable.
- Wait briefly for missing or disabled controls. OmniDesk checks filled values and avoids repeating clicks after an uncertain result.
- Verify browser-only batches in the original tab without taking a final desktop snapshot. Interrupted batches report completed steps, uncertain outcomes, and remaining work.
- Stop pending waits and prevent overlapping requests from replacing the active task.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.2.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.2.exe`.
