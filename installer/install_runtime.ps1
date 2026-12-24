# Lumina Sync - first-time runtime setup.
# Creates the local Python environment (.venv) and installs the AI packages.
# The installer runs this after copying the files. start.bat also runs it when .venv is missing.
$ErrorActionPreference = "Stop"

# Find the project root (this file sits in the root after install, or in installer\ in the repo)
if (Test-Path (Join-Path $PSScriptRoot "backend\requirements.txt")) {
  $Root = $PSScriptRoot
} else {
  $Root = Split-Path -Parent $PSScriptRoot
}
Set-Location -LiteralPath $Root

function Write-Step([string]$Text) {
  Write-Host ""
  Write-Host "== $Text" -ForegroundColor Cyan
}

function Find-Python {
  $candidates = @()
  $candidates += (Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object { $_.FullName })
  $candidates += (Get-ChildItem "C:\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object { $_.FullName })
  $cmd = Get-Command python.exe -ErrorAction SilentlyContinue
  if ($cmd) { $candidates += $cmd.Source }
  $pyLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($pyLauncher) {
    try {
      $fromLauncher = & $pyLauncher.Source -3 -c "import sys; print(sys.executable)" 2>$null
      if ($LASTEXITCODE -eq 0 -and $fromLauncher) { $candidates += ($fromLauncher | Select-Object -First 1).Trim() }
    } catch { }
  }
  foreach ($c in $candidates) {
    if (-not $c -or -not (Test-Path -LiteralPath $c)) { continue }
    try {
      $ok = & $c -c "import sys; print(1 if sys.version_info >= (3, 10) else 0)" 2>$null
      if ($LASTEXITCODE -eq 0 -and ($ok | Select-Object -First 1).Trim() -eq "1") { return $c }
    } catch { }
  }
  return $null
}

function Install-Python {
  $installer = Get-ChildItem (Join-Path $Root "prereq\python-*-amd64.exe") -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $installer) {
    $installer = Get-ChildItem (Join-Path $Root "installer\cache\python-*-amd64.exe") -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $installer) { throw "Python 3.10 or newer was not found and the bundled Python installer is missing." }
  Write-Host "Python not found. Installing bundled $($installer.Name) for the current user..."
  $p = Start-Process -FilePath $installer.FullName -Wait -PassThru -ArgumentList @(
    "/quiet", "InstallAllUsers=0", "PrependPath=1", "Include_test=0", "Include_launcher=0",
    "Include_doc=0", "Include_tcltk=0", "Include_dev=0", "Include_pip=1"
  )
  if ($p.ExitCode -ne 0) { throw "The Python installer failed (exit code $($p.ExitCode))." }
}

function Invoke-Native([string]$Exe, [string[]]$Arguments) {
  # Native tools write warnings to stderr. Keep them from stopping the script.
  $old = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    # Send output to the window so only the exit code is returned.
    & $Exe @Arguments | Out-Host
    return $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $old
  }
}

function Invoke-Pip([string]$Python, [string[]]$PipArgs, [string]$What) {
  # Try up to 3 times. First-run setup often fails on a short network error.
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    if ($attempt -gt 1) {
      Write-Host "$What failed. Trying again ($attempt of 3)..." -ForegroundColor Yellow
      Start-Sleep -Seconds (3 * $attempt)
    }
    $code = Invoke-Native $Python (@("-m", "pip") + $PipArgs)
    if ($code -eq 0) { return $true }
  }
  return $false
}

function Repair-Pip([string]$Python) {
  # Rebuild pip in the environment when the pip module is broken or missing.
  $code = Invoke-Native $Python @("-m", "ensurepip", "--upgrade")
  if ($code -ne 0) {
    $code = Invoke-Native $Python @("-m", "ensurepip")
  }
  return ($code -eq 0)
}

try {
  Write-Host "============================================================"
  Write-Host "  Lumina Sync - installing Python packages (first-time setup)"
  Write-Host "  This downloads about 3 GB. It can take 5-20 minutes."
  Write-Host "============================================================"

  Write-Step "[1/5] Checking Python 3.10 or newer"
  $python = Find-Python
  if (-not $python) {
    Install-Python
    $python = Find-Python
  }
  if (-not $python) { throw "Python could not be found or installed. Install Python from https://www.python.org/downloads/ and run this installer again." }
  Write-Host "Using Python: $python"
  & $python --version

  $venv = Join-Path $Root ".venv"
  $venvPy = Join-Path $venv "Scripts\python.exe"

  Write-Step "[2/5] Creating the local Python environment (.venv)"
  if (-not (Test-Path -LiteralPath $venvPy)) {
    $code = Invoke-Native $python @("-m", "venv", $venv)
    if ($code -ne 0 -or -not (Test-Path -LiteralPath $venvPy)) { throw "Could not create the Python virtual environment." }
  } else {
    Write-Host "Environment already exists."
  }
  $pipOk = Invoke-Pip $venvPy @("install", "--upgrade", "pip", "setuptools<82", "wheel") "Update pip"
  if (-not $pipOk) {
    Write-Host "Warning: pip could not be updated. Repairing pip and continuing..." -ForegroundColor Yellow
    [void](Repair-Pip $venvPy)
    $pipOk = Invoke-Pip $venvPy @("install", "--upgrade", "pip", "setuptools<82", "wheel") "Update pip"
  }
  if (-not $pipOk) {
    Write-Host "Warning: pip update skipped. The setup will try to continue with the current pip." -ForegroundColor Yellow
  }
  $code = Invoke-Native $venvPy @("-m", "pip", "--version")
  if ($code -ne 0) {
    Write-Host "pip is broken in the local environment. Rebuilding the environment..." -ForegroundColor Yellow
    [void](Repair-Pip $venvPy)
    $code = Invoke-Native $venvPy @("-m", "pip", "--version")
    if ($code -ne 0) {
      Remove-Item -LiteralPath $venv -Recurse -Force -ErrorAction SilentlyContinue
      $code = Invoke-Native $python @("-m", "venv", $venv)
      if ($code -ne 0 -or -not (Test-Path -LiteralPath $venvPy)) { throw "Could not create the Python virtual environment." }
      $pipOk = Invoke-Pip $venvPy @("install", "--upgrade", "pip", "setuptools<82", "wheel") "Update pip"
    }
  }

  Write-Step "[3/5] Installing PyTorch (CUDA build for NVIDIA GPUs; CPU fallback if it fails)"
  $ok = Invoke-Pip $venvPy @("install", "torch", "torchaudio", "--index-url", "https://download.pytorch.org/whl/cu128") "PyTorch (CUDA build)"
  if (-not $ok) {
    Write-Host "CUDA build failed. Installing the CPU build of PyTorch (slower, but works)..." -ForegroundColor Yellow
    $ok = Invoke-Pip $venvPy @("install", "torch", "torchaudio") "PyTorch (CPU build)"
    if (-not $ok) { throw "PyTorch installation failed. Check your internet connection and run this installer again." }
  }

  Write-Step "[4/5] Installing backend packages (FastAPI, faster-whisper, transformers, Demucs)"
  $req = Join-Path $Root "backend\requirements.txt"
  $ok = Invoke-Pip $venvPy @("install", "-r", $req) "Package installation"
  if (-not $ok) { throw "Package installation failed. Check your internet connection and run this installer again." }

  Write-Step "[5/5] Checking FFmpeg"
  $ffmpeg = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
  if (-not $ffmpeg) {
    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
    if ($winget) {
      Write-Host "FFmpeg not found. Trying to install it with winget..."
      $code = Invoke-Native $winget.Source @("install", "--id", "Gyan.FFmpeg", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements")
      if ($code -ne 0) {
        Write-Host "FFmpeg could not be installed automatically. Install it with: winget install Gyan.FFmpeg" -ForegroundColor Yellow
      }
    } else {
      Write-Host "FFmpeg not found. Install it with: winget install Gyan.FFmpeg" -ForegroundColor Yellow
    }
  } else {
    Write-Host "FFmpeg found: $($ffmpeg.Source)"
  }

  Set-Content -LiteralPath (Join-Path $venv ".ready") -Value (Get-Date -Format o) -Encoding ASCII
  Write-Host ""
  Write-Host "============================================================" -ForegroundColor Green
  Write-Host "  Setup complete. Start Lumina Sync from the Start Menu." -ForegroundColor Green
  Write-Host "============================================================" -ForegroundColor Green
  exit 0
} catch {
  Write-Host ""
  Write-Host "SETUP FAILED: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
