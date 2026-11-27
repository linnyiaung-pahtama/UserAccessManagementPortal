@echo off
REM Starts the Access Portal locally: API on http://127.0.0.1:8110, UI on http://localhost:5173
cd /d "%~dp0"
start "UAM backend" cmd /k "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn app.main:app --port 8110 --reload"
start "UAM frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"
timeout /t 4 /nobreak >nul
start "" http://localhost:5173
