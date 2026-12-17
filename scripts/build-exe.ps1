<#
.SYNOPSIS
  Local one-command Windows 11 .exe builder for OmniDesk MCP.
  Produces both NSIS Setup Installer and Portable .exe inside .\release\
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\build-exe.ps1
#>

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    Write-Host '==> [1/4] Installing root dependencies...' -ForegroundColor Cyan
    npm install

    Write-Host '==> [2/4] Running TypeScript check and unit tests...' -ForegroundColor Cyan
    npm run lint
    npm test

    Write-Host '==> [3/4] Building React Console + bundled Node MCP/HTTP server...' -ForegroundColor Cyan
    npm run build

    Write-Host '==> [4/4] Installing isolated desktop/ Electron shell & building Windows .exe...' -ForegroundColor Cyan
    Push-Location (Join-Path $RepoRoot 'desktop')
    try {
        npm install
        npm run dist:win
    } finally {
        Pop-Location
    }

    Write-Host ''
    Write-Host 'Build complete! Output artifacts:' -ForegroundColor Green
    Get-ChildItem -Path (Join-Path $RepoRoot 'release') -Filter '*.exe' | ForEach-Object {
        Write-Host "  - $($_.FullName)" -ForegroundColor White
    }
} finally {
    Pop-Location
}
