# ==============================================================================
# ECCO Procurement Intelligence - Unified Service Launcher
# ==============================================================================
# Starts FastAPI Backend (port 8000) and Vite React Frontend (port 5173)
# Validates Python environment, dependencies, database connection & ports.
# ==============================================================================

[CmdletBinding()]
param (
    [switch]$NoBrowser,
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 5173
)

$ErrorActionPreference = "Stop"
$ProjectRoot = $PSScriptRoot
$BackendDir = Join-Path $ProjectRoot "backend"
$PythonVenv = "C:\ecco-procurement\.venv"
$UvicornExe = Join-Path $PythonVenv "Scripts\uvicorn.exe"
$PythonExe = Join-Path $PythonVenv "Scripts\python.exe"

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "    ECCO Procurement Intelligence - Unified Service Launcher     " -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "Project Directory: $ProjectRoot" -ForegroundColor DarkGray
Write-Host "Backend Directory: $BackendDir" -ForegroundColor DarkGray
Write-Host ""

# ------------------------------------------------------------------------------
# 1. Environment Verification
# ------------------------------------------------------------------------------
Write-Host "[1/6] Verifying Backend Environment..." -ForegroundColor Yellow

if (-not (Test-Path $UvicornExe)) {
    Write-Host "[ERROR] Uvicorn executable not found at: $UvicornExe" -ForegroundColor Red
    Write-Host "Please ensure the virtual environment at C:\ecco-procurement\.venv exists." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $PythonExe)) {
    Write-Host "[ERROR] Python executable not found at: $PythonExe" -ForegroundColor Red
    exit 1
}

Write-Host "  [OK] Python environment found: $PythonVenv" -ForegroundColor Green

# ------------------------------------------------------------------------------
# 2. Dependency Verification
# ------------------------------------------------------------------------------
Write-Host "[2/6] Verifying Python Dependencies..." -ForegroundColor Yellow

$depCheckScript = @"
import sys
required = ['fastapi', 'uvicorn', 'pydantic', 'sqlalchemy', 'psycopg']
missing = []
for pkg in required:
    try:
        __import__(pkg)
    except Exception:
        missing.append(pkg)
if missing:
    print('MISSING:' + ','.join(missing))
    sys.exit(1)
else:
    print('ALL_OK')
    sys.exit(0)
"@

$depResult = & $PythonExe -c $depCheckScript 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Missing required Python packages: $depResult" -ForegroundColor Red
    exit 1
}
Write-Host "  [OK] Core dependencies verified (FastAPI, Uvicorn, Pydantic, SQLAlchemy, Psycopg)" -ForegroundColor Green

# ------------------------------------------------------------------------------
# 3. Database Connectivity Check
# ------------------------------------------------------------------------------
Write-Host "[3/6] Verifying PostgreSQL Connection..." -ForegroundColor Yellow

$dbCheckScript = @"
import os, sys
sys.path.insert(0, r'$BackendDir')
try:
    from database import check_database_connection
    status = check_database_connection()
    if status.get('connected'):
        print('CONNECTED:' + str(status.get('database', 'postgres')))
        sys.exit(0)
    else:
        print('FAILED:' + str(status.get('error', 'Unknown')))
        sys.exit(1)
except Exception as e:
    print('FAILED:' + str(e))
    sys.exit(1)
"@

$dbResult = & $PythonExe -c $dbCheckScript 2>&1

if ($LASTEXITCODE -ne 0) {
    Write-Host "  [!] PostgreSQL connection not established with default configuration." -ForegroundColor Yellow
    Write-Host "  Please provide database password securely." -ForegroundColor Yellow
    $securePass = Read-Host -Prompt "Enter PostgreSQL Password (DB_PASSWORD)" -AsSecureString
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
    $plainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

    $env:DB_PASSWORD = $plainPass

    $dbResult = & $PythonExe -c $dbCheckScript 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[WARNING] PostgreSQL connection failed. Starting backend in degraded mode." -ForegroundColor Yellow
    } else {
        Write-Host "  [OK] Database connected successfully: $dbResult" -ForegroundColor Green
    }
} else {
    Write-Host "  [OK] Database connection verified: $dbResult" -ForegroundColor Green
}

# ------------------------------------------------------------------------------
# 4. Port Conflict Check
# ------------------------------------------------------------------------------
Write-Host "[4/6] Checking Port Availability (Ports $BackendPort, $FrontendPort)..." -ForegroundColor Yellow

function Test-PortInUse($port) {
    try {
        $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($conn) {
            $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
            return [PSCustomObject]@{
                PID = $conn.OwningProcess
                Name = if ($proc) { $proc.ProcessName } else { "Unknown" }
            }
        }
    } catch {}
    return $null
}

$backendPortConflict = Test-PortInUse $BackendPort
if ($backendPortConflict) {
    Write-Host "  [!] Port $BackendPort is already in use by process: $($backendPortConflict.Name) (PID: $($backendPortConflict.PID))" -ForegroundColor Yellow
    try {
        $existingHealth = Invoke-RestMethod -Uri "http://127.0.0.1:$BackendPort/api/v1/health" -Method Get -TimeoutSec 2 -ErrorAction Stop
        if ($existingHealth.status) {
            Write-Host "  [OK] Existing process on port $BackendPort is already an active ECCO Backend instance." -ForegroundColor Green
            $skipBackendLaunch = $true
        }
    } catch {
        Write-Host "[ERROR] Port $BackendPort is occupied by an unrelated service. Please stop PID $($backendPortConflict.PID) first." -ForegroundColor Red
        exit 1
    }
}

$frontendPortConflict = Test-PortInUse $FrontendPort
if ($frontendPortConflict) {
    Write-Host "  [!] Port $FrontendPort is already in use by process: $($frontendPortConflict.Name) (PID: $($frontendPortConflict.PID))" -ForegroundColor Yellow
    $skipFrontendLaunch = $true
}

# ------------------------------------------------------------------------------
# 5. Launch Services
# ------------------------------------------------------------------------------
Write-Host "[5/6] Starting Services..." -ForegroundColor Yellow

# Launch Backend
if (-not $skipBackendLaunch) {
    Write-Host "  >> Launching FastAPI Backend on http://127.0.0.1:$BackendPort ..." -ForegroundColor Cyan
    $backendProcessArgs = @(
        "-NoExit",
        "-Command",
        "& { `$host.UI.RawUI.WindowTitle = 'ECCO FastAPI Backend (Port $BackendPort)'; Set-Location '$BackendDir'; & '$UvicornExe' main:app --host 127.0.0.1 --port $BackendPort --reload }"
    )
    Start-Process powershell -ArgumentList $backendProcessArgs
} else {
    Write-Host "  >> Using existing Backend instance on port $BackendPort." -ForegroundColor Green
}

# Wait for Backend Health
Write-Host "  ... Waiting for Backend to be healthy..." -NoNewline
$backendReady = $false
$maxBackendAttempts = 30

for ($i = 1; $i -le $maxBackendAttempts; $i++) {
    Start-Sleep -Seconds 1
    try {
        $healthResponse = Invoke-RestMethod -Uri "http://127.0.0.1:$BackendPort/api/v1/health" -Method Get -TimeoutSec 2 -ErrorAction Stop
        if ($healthResponse.status -eq "healthy" -or $healthResponse.status -eq "degraded" -or $healthResponse.database) {
            $backendReady = $true
            break
        }
    } catch {
        Write-Host "." -NoNewline
    }
}
Write-Host ""

if (-not $backendReady) {
    Write-Host "[ERROR] Backend did not respond on http://127.0.0.1:$BackendPort/api/v1/health within $maxBackendAttempts seconds." -ForegroundColor Red
    exit 1
}
Write-Host "  [OK] Backend is online and responding healthy!" -ForegroundColor Green

# Launch Frontend
if (-not $skipFrontendLaunch) {
    Write-Host "  >> Launching Vite Frontend on http://localhost:$FrontendPort ..." -ForegroundColor Cyan
    $frontendProcessArgs = @(
        "-NoExit",
        "-Command",
        "& { `$host.UI.RawUI.WindowTitle = 'ECCO React Frontend (Port $FrontendPort)'; Set-Location '$ProjectRoot'; npm run dev }"
    )
    Start-Process powershell -ArgumentList $frontendProcessArgs
} else {
    Write-Host "  >> Using existing Frontend instance on port $FrontendPort." -ForegroundColor Green
}

# Wait for Frontend
Write-Host "  ... Waiting for Frontend server..." -NoNewline
$frontendReady = $false
$maxFrontendAttempts = 15

for ($i = 1; $i -le $maxFrontendAttempts; $i++) {
    Start-Sleep -Seconds 1
    try {
        $req = [System.Net.WebRequest]::Create("http://localhost:$FrontendPort")
        $req.Timeout = 2000
        $res = $req.GetResponse()
        if ($res.StatusCode -eq 200 -or $res.StatusCode -eq "OK") {
            $frontendReady = $true
            $res.Close()
            break
        }
        $res.Close()
    } catch {
        Write-Host "." -NoNewline
    }
}
Write-Host ""

if ($frontendReady) {
    Write-Host "  [OK] Frontend is online on http://localhost:$FrontendPort" -ForegroundColor Green
} else {
    Write-Host "  [!] Frontend starting up; check dedicated terminal window." -ForegroundColor Yellow
}

# ------------------------------------------------------------------------------
# 6. Open Browser and Summary
# ------------------------------------------------------------------------------
Write-Host "[6/6] Finalizing Launch..." -ForegroundColor Yellow

if (-not $NoBrowser) {
    Start-Sleep -Seconds 1
    Write-Host "  >> Opening application in default browser..." -ForegroundColor Cyan
    Start-Process "http://localhost:$FrontendPort"
}

Write-Host ""
Write-Host "==================================================================" -ForegroundColor Green
Write-Host "           ECCO PROCUREMENT INTELLIGENCE IS RUNNING              " -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Green
Write-Host "  Frontend Dashboard : http://localhost:$FrontendPort" -ForegroundColor White
Write-Host "  Backend API Root   : http://127.0.0.1:$BackendPort" -ForegroundColor White
Write-Host "  Interactive Docs   : http://127.0.0.1:$BackendPort/docs" -ForegroundColor White
Write-Host "  Health Endpoint    : http://127.0.0.1:$BackendPort/api/v1/health" -ForegroundColor White
Write-Host "  Synthetic Data     : http://127.0.0.1:$BackendPort/api/v1/synthetic/meta" -ForegroundColor White
Write-Host "==================================================================" -ForegroundColor Green
Write-Host "Ready for HR demo video recording. Press Ctrl+C in server windows to stop." -ForegroundColor DarkGray
Write-Host ""

