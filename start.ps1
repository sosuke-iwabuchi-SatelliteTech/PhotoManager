# PhotoManager 起動スクリプト（Windows PowerShell）
# Docker を起動し、LAN 内からアクセスするための URL（http://<IP>）を表示します。

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Get-LanIpAddress {
    $route = Get-NetRoute -DestinationPrefix "0.0.0.0/0" -ErrorAction SilentlyContinue |
        Where-Object { $_.NextHop -ne "0.0.0.0" } |
        Sort-Object -Property RouteMetric, InterfaceMetric |
        Select-Object -First 1

    if ($route) {
        $ip = Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
            Select-Object -First 1
        if ($ip) {
            return $ip.IPAddress
        }
    }

    $fallback = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object {
            $_.IPAddress -match "^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)" -and
            $_.InterfaceAlias -notmatch "vEthernet|Docker|WSL|Loopback"
        } |
        Select-Object -First 1

    if ($fallback) {
        return $fallback.IPAddress
    }

    return $null
}

$envPath = Join-Path $PSScriptRoot ".env"
$port = "80"
if (Test-Path $envPath) {
    $match = Get-Content -Path $envPath | Where-Object { $_ -match "^PORT=(\d+)$" } | Select-Object -First 1
    if ($match) {
        $port = $Matches[1]
    }
}

Write-Host "Docker コンテナを起動します..." -ForegroundColor Cyan
docker compose up -d
if ($LASTEXITCODE -ne 0) {
    Write-Host "docker compose up -d に失敗しました。" -ForegroundColor Red
    exit $LASTEXITCODE
}

$lanIp = Get-LanIpAddress
$suffix = if ($port -eq "80") { "" } else { ":$port" }

Write-Host ""
Write-Host "起動完了！" -ForegroundColor Green
Write-Host "  このPCから     : http://localhost$suffix"
if ($lanIp) {
    Write-Host "  スマホ・他PCから: http://$lanIp$suffix" -ForegroundColor Yellow
}
Write-Host ""
Write-Host "※ 外付けHDDを取り外す前は必ず 'docker compose down' を実行してください。"
