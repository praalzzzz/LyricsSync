@echo off
setlocal EnableExtensions
cd /d "%~dp0.."

echo [1/3] Building the frontend...
pushd frontend
call npm install --no-audit --no-fund
if errorlevel 1 ( echo Frontend npm install failed. & popd & exit /b 1 )
call npm run build
if errorlevel 1 ( echo Frontend build failed. & popd & exit /b 1 )
popd

echo [2/3] Downloading the bundled Python installer...
if not exist "installer\cache" mkdir "installer\cache"
if not exist "installer\cache\python-3.14.6-amd64.exe" (
  curl -L -o "installer\cache\python-3.14.6-amd64.exe" "https://www.python.org/ftp/python/3.14.6/python-3.14.6-amd64.exe"
  if errorlevel 1 ( echo Python download failed. & exit /b 1 )
)

echo [3/3] Compiling the installer with Inno Setup...
set "ISCC=%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" (
  echo Inno Setup 6 was not found. Install it with: winget install JRSoftware.InnoSetup
  exit /b 1
)
"%ISCC%" "installer\LuminaSync.iss"
if errorlevel 1 ( echo Installer build failed. & exit /b 1 )
echo.
echo Done: installer\Output\LuminaSync-Setup-1.1.0.exe
