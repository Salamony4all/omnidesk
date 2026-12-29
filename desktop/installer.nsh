!macro customInstall
  ; Clean stale Chromium SW/HTTP/code caches from older installs so updated builds
  ; never show a white screen or require Ctrl+Shift+R.
  ; Strictly preserves user settings, API keys (.env, providers.json), sessions, and pairing JSON.
  RMDir /r "$APPDATA\omnidesk-mcp-desktop\Service Worker"
  RMDir /r "$APPDATA\omnidesk-mcp-desktop\Cache"
  RMDir /r "$APPDATA\omnidesk-mcp-desktop\Code Cache"
  RMDir /r "$APPDATA\omnidesk-mcp-desktop\GPUCache"
  RMDir /r "$APPDATA\OmniDesk MCP\Service Worker"
  RMDir /r "$APPDATA\OmniDesk MCP\Cache"
  RMDir /r "$APPDATA\OmniDesk MCP\Code Cache"
  RMDir /r "$APPDATA\OmniDesk MCP\GPUCache"
!macroend
