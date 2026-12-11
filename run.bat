@echo off
REM Starts FinPilot: backend (FastAPI :8000) and frontend (Next.js :3000) in separate windows.
set ROOT=%~dp0

if not exist "%ROOT%backend\.venv\Scripts\activate.bat" (
  echo Creating backend venv...
  python -m venv "%ROOT%backend\.venv" || goto :fail
)
REM Install (or finish a failed install) until the server program is present.
if not exist "%ROOT%backend\.venv\Scripts\uvicorn.exe" (
  echo Installing backend requirements...
  "%ROOT%backend\.venv\Scripts\python.exe" -m pip install -r "%ROOT%backend\requirements.txt" "uvicorn[standard]==0.34.0" || goto :fail
)
if not exist "%ROOT%frontend\node_modules" (
  echo Installing frontend dependencies...
  pushd "%ROOT%frontend" && call npm install || goto :fail
  popd
)

start "FinPilot Backend" cmd /k "cd /d %ROOT%backend && call .venv\Scripts\activate.bat && python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"
start "FinPilot Frontend" cmd /k "cd /d %ROOT%frontend && npm run dev"

echo Backend:  http://127.0.0.1:8000/docs
echo Frontend: http://localhost:3000
exit /b 0

:fail
echo Setup failed.
pause
exit /b 1
