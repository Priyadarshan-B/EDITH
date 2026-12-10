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

# Ensure User-scoped toolchain variables (JDK, Android SDK, Gradle, Ollama) are loaded even in older shells
foreach ($envName in @("JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "GRADLE_USER_HOME", "OLLAMA_MODELS")) {
    $curVal = [System.Environment]::GetEnvironmentVariable($envName, "Process")
    if (-not $curVal) {
        $userVal = [System.Environment]::GetEnvironmentVariable($envName, "User")
        if ($userVal) {
            [System.Environment]::SetEnvironmentVariable($envName, $userVal, "Process")
        }
    }
}
foreach ($extraBin in @("$env:JAVA_HOME\bin", "$env:ANDROID_HOME\platform-tools", "$env:ANDROID_HOME\cmdline-tools\latest\bin")) {
    if ($extraBin -and (Test-Path $extraBin) -and ($env:Path -notlike "*$extraBin*")) {
        $env:Path = "$extraBin;$env:Path"
    }
}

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
$metroProc = $null

function Wait-LocalPort {
    param([int]$Port, [int]$TimeoutSeconds = 30)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(250, $false) -and $client.Connected) {
                $client.EndConnect($iar)
                return $true
            }
        } catch { } finally {
            $client.Close()
        }
        Start-Sleep -Milliseconds 300
    }
    return $false
}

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
    } elseif ($Windows -or $Android) {
        Write-Host "`n[3/3] Starting Metro Bundler on port $METRO_PORT..." -ForegroundColor Green
        $metroProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npx react-native start --port $METRO_PORT --host 0.0.0.0" -WorkingDirectory $frontendDir -PassThru -NoNewWindow
        if (-not (Wait-LocalPort -Port $METRO_PORT -TimeoutSeconds 35)) {
            Write-Host "Warning: Metro did not respond on port $METRO_PORT within 35s; continuing launch..." -ForegroundColor DarkYellow
        }
        if ($Windows) {
            Write-Host "Launching React Native Windows Desktop App..." -ForegroundColor Green
            npx react-native run-windows --no-packager
        } else {
            Write-Host "Launching React Native Android App..." -ForegroundColor Green
            npx react-native run-android --no-packager --active-arch-only
        }
        Write-Host "`n[OK] App launched. Backend ($BACKEND_PORT), Voice Worker, and Metro ($METRO_PORT) are active. Press Ctrl+C to stop." -ForegroundColor Cyan
        while ($metroProc -and -not $metroProc.HasExited) {
            Start-Sleep -Seconds 1
        }
    } else {
        Write-Host "`n[3/3] Launching React Native Metro Bundler on port $METRO_PORT..." -ForegroundColor Green
        Write-Host "  In another terminal, run: cd frontend; npx react-native run-windows  (or run-android)" -ForegroundColor DarkCyan
        npx react-native start --port $METRO_PORT --host 0.0.0.0
    }
} finally {
    Set-Location -Path $ROOT_DIR
    Write-Host "`nShutting down EDITH background processes..." -ForegroundColor Yellow
    foreach ($proc in @($metroProc, $backendProc, $voiceProc)) {
        if ($proc -and -not $proc.HasExited) {
            taskkill /T /F /PID $proc.Id 2>$null | Out-Null
        }
    }
    foreach ($pnum in @($BACKEND_PORT, $METRO_PORT)) {
        $leftover = Get-NetTCPConnection -LocalPort $pnum -State Listen -ErrorAction SilentlyContinue
        foreach ($conn in $leftover) {
            if ($conn.OwningProcess -gt 0) {
                taskkill /T /F /PID $conn.OwningProcess 2>$null | Out-Null
            }
        }
    }
    Write-Host "[OK] EDITH services stopped cleanly." -ForegroundColor Cyan
}
