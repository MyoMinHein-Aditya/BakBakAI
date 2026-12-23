<#
.SYNOPSIS
  Safely stops all BakBak.ai project-managed development services.
.DESCRIPTION
  Stops only processes recorded in `.bakbak-dev/state.json` and stops Docker
  `postgres` / `redis` containers ONLY if `start.ps1` started them.
  Never terminates unrelated/system processes and never deletes database volumes or data.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
Set-Location $Root

$StateDir = Join-Path $Root ".bakbak-dev"
$StateFile = Join-Path $StateDir "state.json"

function Stop-ProcessTree {
  param([int]$ProcessId, [string]$Label)
  try {
    $proc = Get-Process -Id $ProcessId -ErrorAction Stop
    if ($proc.HasExited) {
      Write-Host "  - ${Label}: PID $ProcessId already stopped."
      return
    }
    taskkill /PID $ProcessId /T /F *> $null
    Write-Host "  - ${Label}: Stopped PID $ProcessId." -ForegroundColor Green
  } catch {
    Write-Host "  - ${Label}: PID $ProcessId is not running."
  }
}

Write-Host ""
Write-Host "=== BakBak.ai — Stopping Development Environment ===" -ForegroundColor Cyan
Write-Host ""

if (-not (Test-Path $StateFile)) {
  Write-Host "No .bakbak-dev/state.json found. Nothing started by .\start.ps1 to stop." -ForegroundColor Yellow
  exit 0
}

$state = Get-Content $StateFile -Raw | ConvertFrom-Json

# 1. Stop Next.js Web/API process started by start.ps1
if ($state.webPid) {
  Stop-ProcessTree -ProcessId ([int]$state.webPid) -Label "Next.js Web/API"
} else {
  Write-Host "  - Next.js Web/API: No project-managed PID recorded."
}

# 2. Stop BullMQ Worker process started by start.ps1
if ($state.workerPid) {
  Stop-ProcessTree -ProcessId ([int]$state.workerPid) -Label "BullMQ Worker"
} else {
  Write-Host "  - BullMQ Worker: No project-managed PID recorded."
}

# 3. Stop Docker containers ONLY if start.ps1 started them (uses `stop`, never `down -v`)
if (Get-Command docker -ErrorAction SilentlyContinue) {
  if ($state.startedRedisDocker -eq $true) {
    docker compose stop redis *> $null
    if ($LASTEXITCODE -eq 0) {
      Write-Host "  - Redis 7 (Docker): Stopped (volume preserved)." -ForegroundColor Green
    } else {
      Write-Host "  - Redis 7 (Docker): Could not stop cleanly." -ForegroundColor Yellow
    }
  } else {
    Write-Host "  - Redis 7: Not started by start.ps1; left running."
  }

  if ($state.startedPostgresDocker -eq $true) {
    docker compose stop postgres *> $null
    if ($LASTEXITCODE -eq 0) {
      Write-Host "  - PostgreSQL 16 (Docker): Stopped (volume preserved)." -ForegroundColor Green
    } else {
      Write-Host "  - PostgreSQL 16 (Docker): Could not stop cleanly." -ForegroundColor Yellow
    }
  } else {
    Write-Host "  - PostgreSQL 16: Not started by start.ps1; left running."
  }
} else {
  Write-Host "  - Docker CLI not available; skipped container stop."
}

# Clear state file while keeping logs in .bakbak-dev/ for troubleshooting
Remove-Item -Path $StateFile -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Shutdown complete. Logs retained in $StateDir" -ForegroundColor Cyan
Write-Host "Database volumes and project files were NOT modified or deleted." -ForegroundColor Green
Write-Host ""
