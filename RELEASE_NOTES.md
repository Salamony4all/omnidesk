## OmniDesk MCP v1.4.5

### Prioritized Google Model Selection & Automatic Fallback

- **Free-tier limit, speed, and quality prioritization:** Under a Free Google AI key, OmniDesk now ranks and selects models by free-tier headroom, speed, and reliability first (`gemini-3.5-flash-lite` → `gemini-2.5-flash-lite` → `gemini-helium` → `gemini-3.5-flash` / `gemini-2.5-flash` / `gemini-3.8-flash` → `gemini-4-hydrogen`) and keeps strictly rate-limited Pro/flagship models (`gemini-2.5-pro` → `gemini-3.1-pro-preview` → `gemini-4-neon` → `gemini-4-argon` → `gemini-4-carbon`) at the end of the fallback chain.
- **Automatic multi-model fallback & per-model cooldowns:** When a model hits `429` rate limits, `503` high demand, timeouts, or `404`/tier restrictions (even mid-task), OmniDesk automatically switches to the next prioritized model on your key, cools down the failed model briefly so subsequent turns skip it immediately, and streams the model switch live in the capsule.
- **Per-model fast thinking tuning:** Applies `minimal` thinking on `gemini-3.5-flash-lite` and `gemini-helium`, and `low` thinking on `gemini-3.8-flash` / `gemini-3.5-flash` / `gemini-4-*`, preventing 30s+ stalls on simple prompts.

### Opt-In Local Rolling Screen Buffer (RAM-Only · 0 Idle Tokens)

- **Zero-token-idle screen awareness:** Enable **Local Rolling Screen Buffer** under **Settings → Automation & Safety** (plus one-click **Verify Screen Permission**) to locally buffer only the last 4 changed frames in RAM (45s TTL, never written to disk, 0 API tokens while idle).
- **Instant capture & temporal recall:** Gives 0ms screen capture on chat and automatically attaches 1–2 prior changed keyframes only when you ask about something that just changed or flashed (such as *"what just happened?"*), spending zero extra tokens on normal prompts.

### Gemini Computer Use Protocol Fix

- **In-memory `image/png` responses for Computer Use models:** Fixed the HTTP `400 Computer Use Model requires function response to contain an image of mime_type image/png` error on `gemini-3.5-flash-lite`, `gemini-4-*`, `gemini-3.8-flash`, and `computer-use-preview`. Native Computer Use actions now capture a fast in-memory PNG post-action frame (never written to disk) while keeping fast JPEG for normal chat and Live Screen.
- **PNG-safe multi-step memory pruning:** Older Computer Use frames are pruned down to the latest 2 full screenshots and replaced with a 68-byte 1×1 PNG stub so multi-step loops stay lightweight without tripping Google's schema validator.
- **Full native + legacy Computer Use action coverage:** Aligned all legacy Computer Use action names (`click_at`, `type_text_at`, `hover_at`, `scroll_at`, `key_combination`, etc.) across action dispatch and pruning.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.5.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.5.exe`.
