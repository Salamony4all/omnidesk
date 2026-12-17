@echo off
setlocal
REM Zero-Node Stable Stdio Launcher for OmniDesk MCP
REM Installed at: %LOCALAPPDATA%\Programs\OmniDesk MCP\resources\bin\omnidesk-mcp.cmd
REM Launches the bundled Electron binary in pure Node mode pointing to mcp-stdio.cjs
REM so ChatGPT/Codex, Claude Desktop, and Antigravity work without global Node.js
REM and survive in-place updates without changing MCP config paths.

set "BIN_DIR=%~dp0"
for %%I in ("%BIN_DIR%..\..") do set "APP_DIR=%%~fI"

set "ELECTRON_RUN_AS_NODE=1"
set "OMNIDESK_PACKAGED=1"
set "OMNIDESK_RESOURCES_DIR=%APP_DIR%\resources"
set "OMNIDESK_DATA_DIR=%APPDATA%\OmniDesk MCP"

"%APP_DIR%\OmniDesk MCP.exe" "%APP_DIR%\resources\server\mcp-stdio.cjs" %*
endlocal
