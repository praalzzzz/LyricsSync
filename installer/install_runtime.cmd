@echo off
setlocal
title Lumina Sync - Installing packages
echo Installing Lumina Sync packages. This window stays open until it is done.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_runtime.ps1"
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" (
  echo Setup failed. Read the messages above, then run this setup again.
) else (
  echo Setup complete.
)
pause
exit /b %RC%
