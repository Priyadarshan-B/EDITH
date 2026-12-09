param(
    [switch]$Desktop,
    [switch]$Windows,
    [switch]$Android,
    [switch]$MetroOnly,
    [switch]$NoReload
)

# EDITH One-Click Launcher (PowerShell)
# Launches Python Backend, Voice Worker, and React Native Metro / Windows / Android client.

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "      E.D.I.T.H. - Even Dead, I'm The Hero" -ForegroundColor Cyan
Write-Host "  React Native Desktop + Mobile Launcher" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not $env:EDITH_USER_NAME) {
    $env:EDITH_USER_NAME = "Boss"
}
if (-not $env:EDITH_USER_TITLE) {
    $env:EDITH_USER_TITLE = "Boss"
}
Write-Host "Operator Active: $env:EDITH_USER_NAME ($env:EDITH_USER_TITLE)" -ForegroundColor Yellow

$ROOT_DIR = $PSScriptRoot
$VENV_PYTHON = Join-Path $ROOT_DIR ".venv\Scripts\python.exe"
$BACKEND_PORT = 18425
$METRO_PORT = 8081
$BOOT_LOG = Join-Path $ROOT_DIR "data\boot.log"

New-Item -ItemType Directory -Force -Path (Join-Path $ROOT_DIR "data") | Out-Null
$ts = Get-Date -Format "HH:mm:ss"
"$ts | INFO    | launcher - Operator Active: $env:EDITH_USER_NAME ($env:EDITH_USER_TITLE)" | Out-File -FilePath $BOOT_LOG -Encoding utf8
"$ts | INFO    | launcher - Initializing EDITH AI Core Backend on port $BACKEND_PORT..." | Add-Content -Path $BOOT_LOG -Encoding utf8

if (-not (Test-Path $VENV_PYTHON)) {
    Write-Host "Error: Virtual environment python not found at $VENV_PYTHON" -ForegroundColor Red
    exit 1
}

# Clean up any stale process on backend port 18425 or Metro port 8081
foreach ($pnum in @($BACKEND_PORT, $METRO_PORT)) {
    $staleConns = Get-NetTCPConnection -LocalPort $pnum -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $staleConns) {
        if ($conn.OwningProcess -gt 0) {
            Write-Host "Cleaning up stale process (PID $($conn.OwningProcess)) on port $pnum..." -ForegroundColor DarkYellow
            taskkill /T /F /PID $conn.OwningProcess 2>$null | Out-Null
        }
    }
}

# Detect PC LAN IP for Mobile app pairing
$lanIp = "127.0.0.1"
try {
    $ipObj = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.InterfaceAlias -notmatch 'Loopback|vEthernet' -and $_.IPAddress -notmatch '^169\.254\.' -and $_.IPAddress -ne '127.0.0.1' } |
        Select-Object -First 1
    if ($ipObj) { $lanIp = $ipObj.IPAddress }
} catch { }

$env:EDITH_PORT = "$BACKEND_PORT"
$env:EDITH_RELOAD = if ($NoReload) { "false" } else { "true" }

# 1. Start Python Backend
Write-Host "`n[1/3] Launching EDITH AI Core Backend on port $BACKEND_PORT (Hot Reload: $env:EDITH_RELOAD)..." -ForegroundColor Green
$backendProc = Start-Process -FilePath $VENV_PYTHON -ArgumentList "backend/run_backend.py" -WorkingDirectory $ROOT_DIR -PassThru -NoNewWindow

# 2. Start Voice Worker
Write-Host "[2/3] Launching Voice Engine Worker in parallel..." -ForegroundColor Green
"$(Get-Date -Format 'HH:mm:ss') | INFO    | launcher - Launching Backend + Voice Engine Worker in parallel..." | Add-Content -Path $BOOT_LOG -Encoding utf8
$voiceProc = Start-Process -FilePath $VENV_PYTHON -ArgumentList "voice_worker/run_worker.py" -WorkingDirectory $ROOT_DIR -PassThru -NoNewWindow

Write-Host "`n[Mobile App Pairing URL]" -ForegroundColor Magenta
Write-Host "  Enter in Mobile App Server Settings : http://${lanIp}:$BACKEND_PORT" -ForegroundColor White

# Forward backend & Metro ports over USB if an Android device/emulator is connected
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCmd -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe")) {
    $env:Path = "$env:LOCALAPPDATA\Android\Sdk\platform-tools;$env:Path"
    $adbCmd = Get-Command adb -ErrorAction SilentlyContinue
}
if ($adbCmd) {
    $adbLines = & adb devices 2>$null
    foreach ($line in $adbLines) {
        if ($line -match "^(\S+)\s+device$") {
            $devId = $matches[1]
            & adb -s $devId reverse tcp:$BACKEND_PORT tcp:$BACKEND_PORT 2>$null | Out-Null
            & adb -s $devId reverse tcp:$METRO_PORT tcp:$METRO_PORT 2>$null | Out-Null
            Write-Host "  [USB ADB] Forwarded ports $BACKEND_PORT & $METRO_PORT to $devId" -ForegroundColor Cyan
        }
    }
}

# 3. Launch React Native Target
$frontendDir = Join-Path $ROOT_DIR "frontend"
try {
    Set-Location -Path $frontendDir
    if ($Desktop) {
        Write-Host "`n[3/3] Launching EDITH Expo Desktop App (http://localhost:1420)..." -ForegroundColor Green
        $edgeExe = Get-Command msedge -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
        if (-not $edgeExe -and (Test-Path "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe")) {
            $edgeExe = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
        }
        if ($edgeExe) {
            Start-Job -ScriptBlock {
                Start-Sleep -Seconds 4
                Start-Process -FilePath $using:edgeExe -ArgumentList "--app=http://localhost:1420 --window-size=1360,860"
            } | Out-Null
        }
        npx expo start --web --port 1420
    } elseif ($Windows) {
        Write-Host "`n[3/3] Launching React Native Windows Desktop App..." -ForegroundColor Green
        npx react-native run-windows
    } elseif ($Android) {
        Write-Host "`n[3/3] Launching React Native Android App..." -ForegroundColor Green
        npx react-native run-android
    } else {
        Write-Host "`n[3/3] Launching React Native Metro Bundler on port $METRO_PORT..." -ForegroundColor Green
        Write-Host "  In another terminal, run: cd frontend; npx react-native run-windows  (or run-android)" -ForegroundColor DarkCyan
        npx react-native start --port $METRO_PORT --host 0.0.0.0
    }
} finally {
    Set-Location -Path $ROOT_DIR
    Write-Host "`nShutting down EDITH background processes..." -ForegroundColor Yellow
    if ($backendProc -and -not $backendProc.HasExited) {
        taskkill /T /F /PID $backendProc.Id 2>$null | Out-Null
    }
    if ($voiceProc -and -not $voiceProc.HasExited) {
        taskkill /T /F /PID $voiceProc.Id 2>$null | Out-Null
    }
    $leftover = Get-NetTCPConnection -LocalPort $BACKEND_PORT -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $leftover) {
        if ($conn.OwningProcess -gt 0) {
            taskkill /T /F /PID $conn.OwningProcess 2>$null | Out-Null
        }
    }
    Write-Host "[OK] EDITH services stopped cleanly." -ForegroundColor Cyan
}
