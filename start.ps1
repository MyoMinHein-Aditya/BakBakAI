<#
.SYNOPSIS
  Starts the complete BakBak.ai local development environment in one command.
.DESCRIPTION
  Starts (idempotently):
    1. PostgreSQL 16 (Docker service `postgres`, host port 5433 -> container 5432)
    2. Redis 7 (Docker service `redis`, host port 6379)
    3. Next.js 15 Web + API + static frontend (`npm run dev`, port 3000)
    4. BullMQ Background Worker (`npx tsx src/workers/index.ts`, health port 4000)
  Never prints secrets, avoids duplicate instances, and writes logs to `.bakbak-dev/`.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
Set-Location $Root

$StateDir = Join-Path $Root ".bakbak-dev"
$StateFile = Join-Path $StateDir "state.json"
$WebLog = Join-Path $StateDir "web.log"
$WebErrLog = Join-Path $StateDir "web.err.log"
$WorkerLog = Join-Path $StateDir "worker.log"
$WorkerErrLog = Join-Path $StateDir "worker.err.log"

$PostgresPort = if ($env:POSTGRES_PORT) { [int]$env:POSTGRES_PORT } else { 5433 }
$RedisPort = if ($env:REDIS_PORT) { [int]$env:REDIS_PORT } else { 6379 }
$WebPort = if ($env:WEB_PORT) { [int]$env:WEB_PORT } elseif ($env:PORT) { [int]$env:PORT } else { 3000 }
$WorkerPort = if ($env:WORKER_PORT) { [int]$env:WORKER_PORT } else { 4000 }

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

function Test-PortOpen {
  param([int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(500, $false)
    if ($ok -and $client.Connected) {
      $client.EndConnect($iar)
      $client.Close()
      return $true
    }
    $client.Close()
    return $false
  } catch {
    return $false
  }
}

function Test-HttpHealthy {
  param([string]$Url, [string]$RequiredText = "")
  try {
    $resp = Invoke-WebRequest -Uri $Url -Method Get -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
    if ($resp.StatusCode -lt 200 -or $resp.StatusCode -ge 300) { return $false }
    if ($RequiredText -and ($resp.Content -notmatch [regex]::Escape($RequiredText))) { return $false }
    return $true
  } catch {
    return $false
  }
}

function Wait-ForHttp {
  param([string]$Url, [int]$TimeoutSeconds = 45, [string]$RequiredText = "")
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-HttpHealthy -Url $Url -RequiredText $RequiredText) { return $true }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Load-EnvLocalIntoProcess {
  $envPath = Join-Path $Root ".env.local"
  if (-not (Test-Path $envPath)) {
    Write-Host "[WARN] .env.local not found. Copy .env.example to .env.local before running." -ForegroundColor Yellow
    return
  }
  foreach ($line in Get-Content $envPath) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
    $idx = $trimmed.IndexOf("=")
    if ($idx -lt 1) { continue }
    $key = $trimmed.Substring(0, $idx).Trim()
    $val = $trimmed.Substring($idx + 1).Trim()
    if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    if (-not (Test-Path "Env:$key")) {
      Set-Item -Path "Env:$key" -Value $val
    }
  }
}

function Read-State {
  if (Test-Path $StateFile) {
    try { return Get-Content $StateFile -Raw | ConvertFrom-Json } catch { return [PSCustomObject]@{} }
  }
  return [PSCustomObject]@{}
}

function Save-State {
  param([hashtable]$Data)
  $Data | ConvertTo-Json -Depth 4 | Set-Content -Path $StateFile -Encoding UTF8
}

function Is-ProcessAlive {
  param($ProcessId)
  if (-not $ProcessId) { return $false }
  try {
    $p = Get-Process -Id ([int]$ProcessId) -ErrorAction Stop
    return (-not $p.HasExited)
  } catch {
    return $false
  }
}

Write-Host ""
Write-Host "=== BakBak.ai — Starting Development Environment ===" -ForegroundColor Cyan
Write-Host ""

# Load .env.local into current process without printing any values
Load-EnvLocalIntoProcess

$prev = Read-State
$state = @{
  startedPostgresDocker = [bool]($prev.startedPostgresDocker)
  startedRedisDocker    = [bool]($prev.startedRedisDocker)
  webPid                = $prev.webPid
  workerPid             = $prev.workerPid
  webPort               = $WebPort
  workerPort            = $WorkerPort
  postgresPort          = $PostgresPort
  redisPort             = $RedisPort
  startedAt             = (Get-Date).ToString("o")
}

$results = @()

# 1. Docker check & PostgreSQL / Redis
$dockerAvailable = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try {
    docker info --format "{{.ServerVersion}}" *> $null
    if ($LASTEXITCODE -eq 0) { $dockerAvailable = $true }
  } catch {
    $dockerAvailable = $false
  }
}

# PostgreSQL
$pgStatus = "Stopped"
if (Test-PortOpen -Port $PostgresPort) {
  $pgStatus = "Already running"
} elseif ($dockerAvailable) {
  Write-Host "[1/4] Starting PostgreSQL (Docker bakbak-postgres on port $PostgresPort)..." -ForegroundColor Yellow
  docker compose up -d --wait postgres
  if ($LASTEXITCODE -eq 0) {
    $state.startedPostgresDocker = $true
    $pgStatus = "Running (Docker)"
  } else {
    $pgStatus = "Failed to start"
  }
} else {
  $pgStatus = "Blocked (Docker not running)"
}
$results += [PSCustomObject]@{ Service = "PostgreSQL 16"; Port = $PostgresPort; Status = $pgStatus; URL = "localhost:$PostgresPort" }

# Redis
$redisStatus = "Stopped"
if (Test-PortOpen -Port $RedisPort) {
  $redisStatus = "Already running"
} elseif ($dockerAvailable) {
  Write-Host "[2/4] Starting Redis (Docker bakbak-redis on port $RedisPort)..." -ForegroundColor Yellow
  docker compose up -d --wait redis
  if ($LASTEXITCODE -eq 0) {
    $state.startedRedisDocker = $true
    $redisStatus = "Running (Docker)"
  } else {
    $redisStatus = "Failed to start"
  }
} else {
  $redisStatus = "Blocked (Docker not running)"
}
$results += [PSCustomObject]@{ Service = "Redis 7"; Port = $RedisPort; Status = $redisStatus; URL = "localhost:$RedisPort" }

# 2. Next.js Web + API
$webStatus = "Stopped"
if (Is-ProcessAlive -ProcessId $state.webPid) {
  if ($prev.webPort) { $WebPort = [int]$prev.webPort }
  $webStatus = "Already running (PID $($state.webPid))"
} else {
  if ((Test-PortOpen -Port $WebPort) -and -not (Test-HttpHealthy -Url "http://localhost:$WebPort/api/v1/health" -RequiredText "bakbak-web")) {
    $fallbackPort = $null
    for ($p = $WebPort + 1; $p -le $WebPort + 20; $p++) {
      if (-not (Test-PortOpen -Port $p)) {
        $fallbackPort = $p
        break
      }
    }
    if ($fallbackPort) {
      Write-Host "[INFO] Port $WebPort is in use by another app. Using port $fallbackPort for BakBak.ai." -ForegroundColor Yellow
      $WebPort = $fallbackPort
      $state.webPort = $WebPort
    }
  }

  if (Test-PortOpen -Port $WebPort) {
    if (Test-HttpHealthy -Url "http://localhost:$WebPort/api/v1/health" -RequiredText "bakbak-web") {
      $webStatus = "Already running (external)"
    } else {
      $webStatus = "Port conflict ($WebPort in use)"
      Write-Host "[ERROR] Port $WebPort is already in use by another process." -ForegroundColor Red
    }
  } else {
    Write-Host "[3/4] Starting Next.js App (npm run dev -- -p $WebPort)..." -ForegroundColor Yellow
    $webProc = Start-Process -FilePath "npm.cmd" `
      -ArgumentList "run", "dev", "--", "-p", "$WebPort" `
      -WorkingDirectory $Root `
      -RedirectStandardOutput $WebLog `
      -RedirectStandardError $WebErrLog `
      -PassThru -WindowStyle Hidden
    $state.webPid = $webProc.Id
    if (Wait-ForHttp -Url "http://localhost:$WebPort/api/v1/health" -TimeoutSeconds 45 -RequiredText "bakbak-web") {
      $webStatus = "Healthy (PID $($webProc.Id))"
    } elseif (Is-ProcessAlive -ProcessId $webProc.Id) {
      $webStatus = "Running / Degraded (PID $($webProc.Id))"
    } else {
      $webStatus = "Failed (see .bakbak-dev/web.err.log)"
    }
  }
}
$results += [PSCustomObject]@{ Service = "Next.js Web/API"; Port = $WebPort; Status = $webStatus; URL = "http://localhost:$WebPort" }

# 3. BullMQ Background Worker
$workerStatus = "Stopped"
if (Is-ProcessAlive -ProcessId $state.workerPid) {
  $workerStatus = "Already running (PID $($state.workerPid))"
} elseif (Test-PortOpen -Port $WorkerPort) {
  if (Test-HttpHealthy -Url "http://localhost:$WorkerPort/health") {
    $workerStatus = "Already running (external)"
  } else {
    $workerStatus = "Port conflict ($WorkerPort in use)"
    Write-Host "[ERROR] Port $WorkerPort is already in use by another process." -ForegroundColor Red
  }
} else {
  Write-Host "[4/4] Starting BullMQ Worker (src/workers/index.ts on port $WorkerPort)..." -ForegroundColor Yellow
  $workerProc = Start-Process -FilePath "npx.cmd" `
    -ArgumentList "tsx", "src/workers/index.ts" `
    -WorkingDirectory $Root `
    -RedirectStandardOutput $WorkerLog `
    -RedirectStandardError $WorkerErrLog `
    -PassThru -WindowStyle Hidden
  $state.workerPid = $workerProc.Id
  if (Wait-ForHttp -Url "http://localhost:$WorkerPort/health" -TimeoutSeconds 30) {
    $workerStatus = "Healthy (PID $($workerProc.Id))"
  } elseif (Is-ProcessAlive -ProcessId $workerProc.Id) {
    $workerStatus = "Running / Starting (PID $($workerProc.Id))"
  } else {
    $workerStatus = "Failed (see .bakbak-dev/worker.err.log)"
  }
}
$results += [PSCustomObject]@{ Service = "BullMQ Worker"; Port = $WorkerPort; Status = $workerStatus; URL = "http://localhost:$WorkerPort/health" }

Save-State -Data $state

Write-Host ""
Write-Host "=== BakBak.ai Service Summary ===" -ForegroundColor Green
$results | Format-Table -AutoSize
Write-Host "Logs directory: $StateDir"
Write-Host "To stop all project-managed services: .\end.ps1" -ForegroundColor Cyan
Write-Host ""
