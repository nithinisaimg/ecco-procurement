@echo off
title ECCO Procurement Intelligence - Launcher
echo ========================================================
echo  ECCO Procurement Intelligence - Service Launcher
echo ========================================================
echo.
echo [1/2] Starting FastAPI Backend on http://localhost:8000 ...
start "ECCO FastAPI Backend" cmd /k "cd /d "%~dp0backend" && "C:\ecco-procurement\.venv\Scripts\uvicorn.exe" main:app --port 8000 --reload"

timeout /t 3 /nobreak >nul

echo [2/2] Starting Vite Frontend on http://localhost:5173 ...
start "ECCO React Frontend" cmd /k "cd /d "%~dp0" && npm run dev"

echo.
echo ========================================================
echo Both servers are now running in separate terminal windows!
echo - Frontend: http://localhost:5173
echo - Backend:  http://localhost:8000
echo - Swagger:  http://localhost:8000/docs
echo ========================================================
pause
