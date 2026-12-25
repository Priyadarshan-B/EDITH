param(
    [switch]$Desktop,
    [switch]$Windows,
    [switch]$Android,
    [switch]$MetroOnly,
    [switch]$BackendOnly,
    [switch]$WebOnly,
    [switch]$AndroidOnly,
    [switch]$NoReload
)

# EDITH One-Click Launcher (PowerShell)
# Launches Python Backend, Voice Worker, and React Native Metro / Windows / Android client.
#
# Usage:
#   .\run_edith.ps1                  Full stack: backend (18425) + voice worker + Metro (8081)
#   .\run_edith.ps1 -Desktop         Full stack + Web UI at http://localhost:1420 (Edge app window)
#   .\run_edith.ps1 -Windows         Full stack + React Native Windows app
#   .\run_edith.ps1 -Android         Full stack + React Native Android app
#   .\run_edith.ps1 -BackendOnly     ONLY the backend API on port 18425 (no frontend, no voice worker)
#   .\run_edith.ps1 -WebOnly         ONLY the Web UI on http://localhost:1420 (backend must run elsewhere)
#   .\run_edith.ps1 -AndroidOnly     ONLY Metro (8081) + Android build/run (backend must run elsewhere)
#   .\run_edith.ps1 -MetroOnly       Legacy alias of the default full stack
#
# Add -NoReload to any mode to disable backend hot reload.
# The *-Only switches are mutually exclusive and cannot be combined with
# -Desktop / -Windows / -Android. They only clean up and own their own ports,
# so separate terminals can run backend / web / android side by side.

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "      E.D.I.T.H. - Even Dead, I'm The Hero" -ForegroundColor Cyan
Write-Host "  React Native Desktop + Mobile Launcher" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# ---- Mode resolution ------------------------------------------------------ #
$exclusiveModes = @()
if ($BackendOnly.IsPresent) { $exclusiveModes += 'BackendOnly' }
if ($WebOnly.IsPresent)     { $exclusiveModes += 'WebOnly' }
if ($AndroidOnly.IsPresent) { $exclusiveModes += 'AndroidOnly' }
if ($MetroOnly.IsPresent)   { $exclusiveModes += 'MetroOnly' }

if ($exclusiveModes.Count -gt 1) {
    Write-Host "Error: -BackendOnly, -WebOnly, -AndroidOnly and -MetroOnly are mutually exclusive." -ForegroundColor Red
    exit 1
}
if ($exclusiveModes.Count -gt 0 -and ($Desktop.IsPresent -or $Windows.IsPresent -or $Android.IsPresent)) {
    Write-Host "Error: *-Only switches cannot be combined with -Desktop, -Windows or -Android." -ForegroundColor Red
    exit 1
}

# Backend runs in every mode except the frontend-only *-Only modes.
$startsBackend    = -not ($WebOnly.IsPresent -or $AndroidOnly.IsPresent)
# Voice/wake-word worker ships with the full stack only.
$startsVoice      = $startsBackend -and -not ($BackendOnly.IsPresent -or $WebOnly.IsPresent -or $AndroidOnly.IsPresent)
# Native Metro (8081) serves the RN clients; Expo Web (1420) serves the browser UI.
$startsExpoWeb    = $Desktop.IsPresent -or $WebOnly.IsPresent
$startsNativeMetro = -not ($Desktop.IsPresent -or $WebOnly.IsPresent -or $BackendOnly.IsPresent)

if ($exclusiveModes.Count -gt 0) {
    Write-Host "Mode: $($exclusiveModes[0])" -ForegroundColor Magenta
}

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
$WEB_PORT = 1420
$BOOT_LOG = Join-Path $ROOT_DIR "data\boot.log"

# Boot log writes are informational only: a running backend holds the file
# open, so a failed write must never stop the launcher.
function Write-BootLog([string]$Line) {
    try { $Line | Add-Content -Path $BOOT_LOG -Encoding utf8 -ErrorAction Stop } catch { }
}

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
Write-BootLog "$ts | INFO    | launcher - Operator Active: $env:EDITH_USER_NAME ($env:EDITH_USER_TITLE)"
if ($startsBackend) {
    Write-BootLog "$ts | INFO    | launcher - Initializing EDITH AI Core Backend on port $BACKEND_PORT..."
} else {
    Write-BootLog "$ts | INFO    | launcher - Frontend-only mode; backend expected on port $BACKEND_PORT"
}

if (-not (Test-Path $VENV_PYTHON)) {
    Write-Host "Error: Virtual environment python not found at $VENV_PYTHON" -ForegroundColor Red
    exit 1
}

# Ports this mode owns — stale processes are only cleaned for these, so
# side-by-side launches (e.g. -BackendOnly + -WebOnly in two terminals) never kill each other.
$portsToClean = @()
if ($startsBackend)     { $portsToClean += $BACKEND_PORT }
if ($startsNativeMetro) { $portsToClean += $METRO_PORT }
if ($startsExpoWeb)     { $portsToClean += $WEB_PORT }

# Clean up any stale process on the ports this mode owns
foreach ($pnum in $portsToClean) {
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

$backendProc = $null
$voiceProc = $null
$metroProc = $null

# 1. Start Python Backend
if ($startsBackend) {
    Write-Host "`n[1/2] Launching EDITH AI Core Backend on port $BACKEND_PORT (Hot Reload: $env:EDITH_RELOAD)..." -ForegroundColor Green
    $backendProc = Start-Process -FilePath $VENV_PYTHON -ArgumentList "backend/run_backend.py" -WorkingDirectory $ROOT_DIR -PassThru -NoNewWindow
}

# 2. Start Voice Worker (full stack only)
if ($startsVoice) {
    Write-Host "[2/2] Launching Voice Engine Worker in parallel..." -ForegroundColor Green
    Write-BootLog "$(Get-Date -Format 'HH:mm:ss') | INFO    | launcher - Launching Backend + Voice Engine Worker in parallel..."
    $voiceProc = Start-Process -FilePath $VENV_PYTHON -ArgumentList "voice_worker/run_worker.py" -WorkingDirectory $ROOT_DIR -PassThru -NoNewWindow
}

if ($startsBackend) {
    Write-Host "`n[Mobile App Pairing URL]" -ForegroundColor Magenta
    Write-Host "  Enter in Mobile App Server Settings : http://${lanIp}:$BACKEND_PORT" -ForegroundColor White
}

# Forward backend & Metro ports over USB if an Android device/emulator is connected
if (-not $WebOnly.IsPresent) {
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
}

# 3. Launch React Native Target
$frontendDir = Join-Path $ROOT_DIR "frontend"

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
    if ($startsExpoWeb) {
        Write-Host "`n[3/3] Launching EDITH Web UI on http://localhost:$WEB_PORT..." -ForegroundColor Green
        if (-not $startsBackend) {
            Write-Host "  Note: backend not started here — run '.\run_edith.ps1 -BackendOnly' in another terminal first." -ForegroundColor DarkCyan
        }
        if ($Desktop) {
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
        }
        npx expo start --web --port 1420
    } elseif ($Windows -or $Android -or $AndroidOnly) {
        Write-Host "`n[3/3] Starting Metro Bundler on port $METRO_PORT..." -ForegroundColor Green
        if (-not $startsBackend) {
            Write-Host "  Note: backend not started here — run '.\run_edith.ps1 -BackendOnly' in another terminal first." -ForegroundColor DarkCyan
        }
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
    } elseif ($BackendOnly) {
        # -BackendOnly: keep this terminal attached to the backend so Ctrl+C stops it cleanly.
        Write-Host "`n[OK] Backend API running on http://127.0.0.1:$BACKEND_PORT (health: /health). Press Ctrl+C to stop." -ForegroundColor Cyan
        while ($backendProc -and -not $backendProc.HasExited) {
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
    foreach ($pnum in $portsToClean) {
        $leftover = Get-NetTCPConnection -LocalPort $pnum -State Listen -ErrorAction SilentlyContinue
        foreach ($conn in $leftover) {
            if ($conn.OwningProcess -gt 0) {
                taskkill /T /F /PID $conn.OwningProcess 2>$null | Out-Null
            }
        }
    }
    Write-Host "[OK] EDITH services stopped cleanly." -ForegroundColor Cyan
}