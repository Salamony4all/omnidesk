## OmniDesk MCP v1.4.5

### Gemini Computer Use Protocol Fix

- **In-memory `image/png` responses for Computer Use models:** Fixed the HTTP `400 Computer Use Model requires function response to contain an image of mime_type image/png` error on `gemini-3.5-flash-lite`, `gemini-4-*`, `gemini-3.8-flash`, and `computer-use-preview`. Native Computer Use actions now capture a fast in-memory PNG post-action frame (never written to disk) while keeping fast JPEG for normal chat and Live Screen.
- **PNG-safe multi-step memory pruning:** Older Computer Use frames are pruned down to the latest 2 full screenshots and replaced with a 68-byte 1×1 PNG stub so multi-step loops stay lightweight without tripping Google's schema validator.
- **Full native + legacy Computer Use action coverage:** Aligned all legacy Computer Use action names (`click_at`, `type_text_at`, `hover_at`, `scroll_at`, `key_combination`, etc.) across action dispatch and pruning.

### Update on Windows

**Installed edition** — Open **Settings → Updates & Shell → Check Updates**, select **Download**, then choose **Restart & Install** after active tasks finish. For a manual installation, use `OmniDesk-MCP-Setup-1.4.5.exe`.

**Portable edition** — Close the running copy and replace it with `OmniDesk-MCP-Portable-1.4.5.exe`.
