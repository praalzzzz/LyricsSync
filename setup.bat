@echo off
setlocal EnableExtensions
title Lumina Sync - Setup
cd /d "%~dp0"

echo ============================================================
echo   Lumina Sync - Lyrics Synchronization Studio : SETUP
echo ============================================================
echo.

REM ---------- 1. Check prerequisites ----------
where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python was not found on PATH.
  echo         Install Python 3.11 or newer from https://www.python.org/downloads/
  echo         and tick "Add python.exe to PATH" during installation.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH.
  echo         Install Node.js 20 or newer from https://nodejs.org/
  pause
  exit /b 1
)
where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [WARNING] FFmpeg was not found on PATH.
  echo           Lumina Sync needs FFmpeg to decode audio and render video.
  echo           Install it now with:  winget install Gyan.FFmpeg
  echo           Then close and reopen this window and run setup.bat again.
  echo.
)

echo [1/5] Python and Node.js found:
python --version
node --version
echo.

REM ---------- 2. Python virtual environment ----------
if not exist ".venv\Scripts\python.exe" (
  echo [2/5] Creating Python virtual environment in .venv ...
  python -m venv .venv
  if errorlevel 1 (
    echo [ERROR] Could not create the virtual environment.
    pause
    exit /b 1
  )
) else (
  echo [2/5] Python virtual environment already exists.
)
set "PY=.venv\Scripts\python.exe"
"%PY%" -m pip install --upgrade pip setuptools wheel

REM ---------- 3. PyTorch with CUDA, fallback to CPU ----------
echo.
echo [3/5] Installing PyTorch (CUDA 12.8 build for NVIDIA GPUs) ...
"%PY%" -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
if errorlevel 1 (
  echo.
  echo [WARNING] CUDA build install failed. Installing the CPU build of PyTorch instead.
  echo           Synchronization still works, but it will be slower.
  "%PY%" -m pip install torch torchaudio
)

echo.
echo [4/5] Installing backend packages (FastAPI, faster-whisper, transformers, Demucs) ...
"%PY%" -m pip install -r backend\requirements.txt
if errorlevel 1 (
  echo [ERROR] Backend package installation failed. Check your internet connection and try again.
  pause
  exit /b 1
)

REM ---------- 5. Frontend ----------
echo.
echo [5/5] Installing and building the frontend ...
pushd frontend
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo [ERROR] npm install failed.
  popd
  pause
  exit /b 1
)
call npm run build
if errorlevel 1 (
  echo [ERROR] Frontend build failed.
  popd
  pause
  exit /b 1
)
popd

echo.
echo ============================================================
echo   Setup complete.
echo   Start the studio with:  start.bat
echo.
echo   The first synchronization downloads AI models:
echo     Whisper "small"   ~ 480 MB
echo     wav2vec2 alignment ~ 360 MB
echo   They are cached and reused on later runs.
echo ============================================================
pause
