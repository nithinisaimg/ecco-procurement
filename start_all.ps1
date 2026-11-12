# ECCO Procurement Intelligence - Launcher Script
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " ECCO Procurement Intelligence - Service Launcher" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Launch FastAPI Backend
Write-Host "[1/2] Launching FastAPI Backend on http://localhost:8000 ..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot\backend'; & 'C:\ecco-procurement\.venv\Scripts\uvicorn.exe' main:app --port 8000 --reload"

Start-Sleep -Seconds 3

# 2. Launch Vite Frontend
Write-Host "[2/2] Launching Vite Frontend on http://localhost:5173 ..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot'; npm run dev"

Write-Host ""
Write-Host "========================================================" -ForegroundColor Green
Write-Host "Both servers launched in dedicated terminal windows!" -ForegroundColor Green
Write-Host " - Frontend UI:  http://localhost:5173" -ForegroundColor Green
Write-Host " - Backend API:  http://localhost:8000" -ForegroundColor Green
Write-Host " - Swagger Docs: http://localhost:8000/docs" -ForegroundColor Green
Write-Host "========================================================" -ForegroundColor Green
