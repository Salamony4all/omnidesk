## OmniDesk MCP v1.6.0

### Chat-First Phone Remote, On-Demand 30–60 FPS WebRTC Live Desktop Video & Skydive Screen Guidance

- **Chat-First Phone Remote with On-Demand Live Screen Streaming:** Pairs into a lightweight, zero-capture chat-only view by default (`0%` screen capture CPU/GPU/bandwidth until needed). Tap **Stream Screen** anytime to start streaming your live Windows desktop right alongside the chat (Split / Screen / Chat in portrait, side-by-side split pane in landscape with full touch controls visible above the fold), and toggle it off anytime to stop capture immediately.
- **30–60 FPS WebRTC Hardware-Accelerated Live Video:** Streams your real Windows desktop directly to your phone's browser using Electron's built-in Chromium WebRTC stack (zero extra downloads, $0 relay cost, zero capture popups). Automatically pauses server JPEG frame captures while WebRTC is connected, smoothly adapts bitrate and framerate across **Fluid / Balanced / Saver** modes and network latency, shows live mobile transport status (**Chat Ready**, **Live Video**, **Live Stream**, **HTTP Fallback**), and seamlessly falls back to the WebSocket GPU `<canvas>` stream on strict firewalls.
- **Instant Bidirectional Touch, Drag-and-Drop & Cursor Gliding (`/api/remote/ws`):** Low-latency remote taps, double-clicks, right-clicks, drag gestures, scroll, typing, hotkeys, and trackpad cursor gliding stay active over WebSocket while WebRTC carries smooth video.
- **Skydive-Style Live Screen Annotations & Guide Mode (`annotate_screen`):** MCP hosts and the local agent can draw temporary click-through circles, boxes, arrows, and callout badges directly over your Windows desktop and synced over Phone Remote's live video/canvas — safe and allowed even in **Read-Only** mode.

### Included from v1.4.14

- **Built-In Anywhere Cloudflare HTTPS Tunnel:** One-click `https://*.trycloudflare.com` remote access with zero VPN, zero phone app, and isolated bridge exposure (`127.0.0.1:3841`).
- **Hardened Mid-Loop Gemini Fallback & Copy Chat:** Compacts prior tool history cleanly across mid-loop model fallbacks, prevents duplicate file variants, and provides one-click **Copy chat**, **Copy**, and error **Copy** controls.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.6.0.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.6.0.exe`.
