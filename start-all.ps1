$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendDir = Join-Path $repoRoot "ARGUS-main"
$frontendDir = Join-Path $repoRoot "argus-v2"

function Test-TcpPort {
    param([string]$HostName, [int]$Port, [int]$TimeoutMs = 1500)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect($HostName, $Port, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        if ($connected -and $client.Connected) {
            $client.EndConnect($iar) | Out-Null
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Get-PortOwner {
    param([int]$Port)
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) { return $null }
    $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    if ($proc) {
        $started = try { $proc.StartTime.ToString("yyyy-MM-dd HH:mm:ss") } catch { "unknown" }
        return [PSCustomObject]@{
            Pid = $proc.Id
            Name = $proc.ProcessName
            StartTime = $started
        }
    }
    return [PSCustomObject]@{
        Pid = $conn.OwningProcess
        Name = "unknown"
        StartTime = "unknown"
    }
}

Write-Host "Checking prerequisite services on localhost..."
$deps = @(
    @{ Name = "MySQL"; Port = 3306 },
    @{ Name = "Postgres"; Port = 5432 },
    @{ Name = "Redis"; Port = 6379 },
    @{ Name = "MongoDB"; Port = 27017 },
    @{ Name = "Ollama"; Port = 11434 }
)
$unreachable = @()
foreach ($dep in $deps) {
    if (Test-TcpPort -HostName "127.0.0.1" -Port $dep.Port) {
        Write-Host ("  [OK] {0} (port {1})" -f $dep.Name, $dep.Port)
    } else {
        Write-Host ("  [UNREACHABLE] {0} (port {1})" -f $dep.Name, $dep.Port) -ForegroundColor Yellow
        $unreachable += "$($dep.Name):$($dep.Port)"
    }
}
if ($unreachable.Count -gt 0) {
    Write-Host ("Unreachable dependencies: {0}" -f ($unreachable -join ", ")) -ForegroundColor Red
}

$services = @(
    @{
        Name = "Backend"
        Port = 8080
        Url = "http://localhost:8080/api/causal/health"
        WorkDir = $backendDir
        Args = @("-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $backendDir "run-backend.ps1"))
    },
    @{
        Name = "OCR"
        Port = 9090
        Url = "http://localhost:9090/health"
        WorkDir = $backendDir
        Args = @("-NoExit", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $backendDir "run-ocr.ps1"))
    },
    @{
        Name = "Frontend"
        Port = 5173
        Url = "http://localhost:5173"
        WorkDir = $frontendDir
        Args = @("-NoExit", "-Command", "npm.cmd run dev")
    }
)

Write-Host "`nStarting ARGUS services..."
foreach ($svc in $services) {
    $owner = Get-PortOwner -Port $svc.Port
    if ($owner) {
        Write-Host ("  {0} port {1} already in use by PID {2} ({3}, started {4}); skipping duplicate." -f $svc.Name, $svc.Port, $owner.Pid, $owner.Name, $owner.StartTime)
    } else {
        Start-Process -FilePath "powershell.exe" -WorkingDirectory $svc.WorkDir -ArgumentList $svc.Args | Out-Null
        Write-Host ("  Started {0} in a new PowerShell window (port {1})." -f $svc.Name, $svc.Port)
    }
}

Write-Host "`nWaiting for health endpoints..."
$deadline = (Get-Date).AddSeconds(120)
$results = @{}
while ((Get-Date) -lt $deadline) {
    $allUp = $true
    foreach ($svc in $services) {
        if ($results[$svc.Name] -and $results[$svc.Name].Status -eq "UP") { continue }
        try {
            $resp = Invoke-WebRequest -Uri $svc.Url -UseBasicParsing -TimeoutSec 3
            $owner = Get-PortOwner -Port $svc.Port
            $results[$svc.Name] = [PSCustomObject]@{
                Service = $svc.Name
                Port = $svc.Port
                URL = $svc.Url
                Status = "UP"
                HTTP = [int]$resp.StatusCode
                PID = if ($owner) { $owner.Pid } else { "-" }
                Started = if ($owner) { $owner.StartTime } else { "-" }
            }
        } catch {
            $allUp = $false
        }
    }
    if ($allUp) { break }
    Start-Sleep -Seconds 2
}

foreach ($svc in $services) {
    if (-not $results[$svc.Name]) {
        $owner = Get-PortOwner -Port $svc.Port
        $results[$svc.Name] = [PSCustomObject]@{
            Service = $svc.Name
            Port = $svc.Port
            URL = $svc.Url
            Status = "DOWN"
            HTTP = "-"
            PID = if ($owner) { $owner.Pid } else { "-" }
            Started = if ($owner) { $owner.StartTime } else { "-" }
        }
    }
}

Write-Host "`nARGUS Service Status:"
$services | ForEach-Object { $results[$_.Name] } | Format-Table -AutoSize
