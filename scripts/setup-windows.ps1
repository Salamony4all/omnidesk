<#
.SYNOPSIS
  One-click Windows configurator for OmniDesk MCP.
  Detects Installed .exe mode or Local Dev mode, creates/preserves %APPDATA%\OmniDesk MCP\.env,
  and safely backs up + merges MCP server entries into Codex Desktop, Claude Desktop, and Antigravity.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1
#>

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$InstalledShim = Join-Path $env:LOCALAPPDATA 'Programs\OmniDesk MCP\resources\bin\omnidesk-mcp.cmd'
$DataDir = Join-Path $env:APPDATA 'OmniDesk MCP'
$EnvFile = Join-Path $DataDir '.env'

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

# 1. Detect Installed .exe mode vs Local Dev mode
if (Test-Path $InstalledShim) {
    $Mode = 'installed-exe'
    $StdioCommand = $InstalledShim
    $StdioArgs = @()
    Write-Host "Detected Installed .exe mode: $InstalledShim" -ForegroundColor Green
} else {
    $Mode = 'local-dev'
    $DevEntry = Join-Path $RepoRoot 'server\mcp\stdio.ts'
    $StdioCommand = 'npx'
    $StdioArgs = @('tsx', $DevEntry)
    Write-Host "Installed .exe not found; using Local Dev mode ($DevEntry)." -ForegroundColor Yellow
}

# 2. Create or preserve %APPDATA%\OmniDesk MCP\.env
if (-not (Test-Path $EnvFile)) {
    Write-Host ''
    Write-Host 'Optional Worker Keys (press Enter to skip if using Direct Host Control only):' -ForegroundColor Cyan
    $geminiKey = Read-Host 'GEMINI_API_KEY (optional)'
    $openaiKey = Read-Host 'OPENAI_API_KEY (optional)'
    $mcpToken  = Read-Host 'OMNIDESK_MCP_TOKEN for Streamable HTTP Bearer auth (optional)'

    $envLines = @(
        "GEMINI_API_KEY=""$geminiKey""",
        "OPENAI_API_KEY=""$openaiKey""",
        'OPENAI_BASE_URL="https://api.openai.com/v1"',
        'OLLAMA_BASE_URL="http://127.0.0.1:11434"',
        "OMNIDESK_MCP_TOKEN=""$mcpToken""",
        'PORT="3840"'
    )
    Set-Content -Path $EnvFile -Value ($envLines -join "`r`n") -Encoding UTF8
    Write-Host "Created $EnvFile" -ForegroundColor Green
} else {
    Write-Host "Preserved existing $EnvFile (no secrets overwritten)." -ForegroundColor Green
}

function Backup-IfExists([string]$PathToBackup) {
    if (Test-Path $PathToBackup) {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        Copy-Item -Path $PathToBackup -Destination "$PathToBackup.bak.$stamp" -Force
    }
}

# 3. Merge into ChatGPT / Codex Desktop (%USERPROFILE%\.codex\config.toml) with forward slashes
$CodexDir = Join-Path $env:USERPROFILE '.codex'
$CodexToml = Join-Path $CodexDir 'config.toml'
if (-not (Test-Path $CodexDir)) { New-Item -ItemType Directory -Path $CodexDir -Force | Out-Null }
Backup-IfExists $CodexToml

$cmdForward = $StdioCommand.Replace('\', '/')
$argsToml = ($StdioArgs | ForEach-Object { '"' + $_.Replace('\', '/') + '"' }) -join ', '
$codexBlock = @"

[mcp_servers.omnidesk]
command = "$cmdForward"
args = [$argsToml]
startup_timeout_sec = 30
tool_timeout_sec = 300
"@

$existingToml = if (Test-Path $CodexToml) { Get-Content -Path $CodexToml -Raw } else { '' }
if ($existingToml -notmatch '\[mcp_servers\.omnidesk\]') {
    Add-Content -Path $CodexToml -Value $codexBlock -Encoding UTF8
    Write-Host "Merged [mcp_servers.omnidesk] into $CodexToml" -ForegroundColor Green
} else {
    Write-Host "Codex config already defines [mcp_servers.omnidesk] ($CodexToml)." -ForegroundColor Yellow
}

# 4. Merge into Claude Desktop (%APPDATA%\Claude\claude_desktop_config.json)
function Merge-McpJsonConfig([string]$JsonPath, [bool]$IncludeTimeout) {
    $parent = Split-Path -Parent $JsonPath
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Backup-IfExists $JsonPath

    $doc = if (Test-Path $JsonPath) {
        try { Get-Content -Path $JsonPath -Raw | ConvertFrom-Json -AsHashtable } catch { @{} }
    } else {
        @{}
    }
    if (-not $doc.ContainsKey('mcpServers') -or $null -eq $doc['mcpServers']) {
        $doc['mcpServers'] = @{}
    }

    $entry = [ordered]@{
        command = $StdioCommand
        args    = $StdioArgs
    }
    if ($IncludeTimeout) {
        $entry['timeoutSeconds'] = 300
    }
    $doc['mcpServers']['omnidesk'] = $entry
    $doc | ConvertTo-Json -Depth 8 | Set-Content -Path $JsonPath -Encoding UTF8
    Write-Host "Merged omnidesk into $JsonPath" -ForegroundColor Green
}

$ClaudeConfig = Join-Path $env:APPDATA 'Claude\claude_desktop_config.json'
Merge-McpJsonConfig -JsonPath $ClaudeConfig -IncludeTimeout $false

# 5. Merge into Google Antigravity (%USERPROFILE%\.gemini\config\mcp_config.json)
$AntigravityConfig = Join-Path $env:USERPROFILE '.gemini\config\mcp_config.json'
Merge-McpJsonConfig -JsonPath $AntigravityConfig -IncludeTimeout $true

Write-Host ''
Write-Host '=== Verification Commands ===' -ForegroundColor Cyan
if ($Mode -eq 'installed-exe') {
    Write-Host "  npx @modelcontextprotocol/inspector `"$InstalledShim`""
} else {
    Write-Host '  npx @modelcontextprotocol/inspector npm run mcp:stdio'
}
Write-Host '  agy mcp list'
Write-Host '  curl.exe -s http://127.0.0.1:3840/api/health'
Write-Host ''
Write-Host 'OmniDesk MCP setup complete!' -ForegroundColor Green
