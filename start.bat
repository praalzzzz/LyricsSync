@echo off
setlocal EnableExtensions
title Lumina Sync - Lyrics Synchronization Studio
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo First run: setting up the Python environment...
  if exist "install_runtime.cmd" (
    call "install_runtime.cmd"
  ) else if exist "installer\install_runtime.cmd" (
    call "installer\install_runtime.cmd"
  )
)

if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] Setup is not complete. Run the Lumina Sync installer again.
  pause
  exit /b 1
)

if not exist "frontend\dist\index.html" (
  echo [ERROR] Frontend files are missing. Run the Lumina Sync installer again.
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [WARNING] FFmpeg is not on PATH. Audio decoding and video rendering will fail.
  echo           Install it with:  winget install Gyan.FFmpeg
  echo.
)

echo ============================================================
echo   Lumina Sync is starting on http://127.0.0.1:8000
echo   Your browser will open automatically in a few seconds.
echo   Keep this window open while you use the studio.
echo   Press Ctrl+C to stop the server.
echo ============================================================
echo.

REM Open the browser after the server has had time to start
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start http://127.0.0.1:8000"

".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --app-dir backend

echo.
echo Server stopped.
pause
