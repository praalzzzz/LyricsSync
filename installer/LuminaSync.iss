; Lumina Sync - Windows installer (Inno Setup 6)
; Build with: installer\build_installer.cmd  (or ISCC.exe installer\LuminaSync.iss)

#define MyAppName "Lumina Sync"
#define MyAppVersion "1.2.0"
#define MyAppPublisher "praalzzzz"
#define MyAppURL "https://github.com/praalzzzz/LyricsSync"
#define MyAppExeName "start.bat"
#define MyPythonInstaller "python-3.14.6-amd64.exe"

[Setup]
AppId={{7E2B1A54-4C1D-4A0E-9C7B-3E5B0E0A11C2}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
VersionInfoVersion={#MyAppVersion}
DefaultDirName={autopf}\Lumina Sync
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=Output
OutputBaseFilename=LuminaSync-Setup-{#MyAppVersion}
SetupIconFile=assets\app.ico
UninstallDisplayIcon={app}\LuminaSync.ico
UninstallDisplayName={#MyAppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
DisableWelcomePage=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked
Name: "runtime"; Description: "Install Python packages now (needs internet, about 3 GB: PyTorch, Whisper, Demucs, FFmpeg)"; GroupDescription: "First-time setup:"; Flags: checkedonce
Name: "launch"; Description: "Start Lumina Sync after setup"; GroupDescription: "After setup:"; Flags: checkedonce

[Files]
Source: "..\backend\app\*.py"; DestDir: "{app}\backend\app"; Flags: ignoreversion
Source: "..\backend\requirements.txt"; DestDir: "{app}\backend"; Flags: ignoreversion
Source: "..\frontend\dist\*"; DestDir: "{app}\frontend\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\start.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "install_runtime.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "install_runtime.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "assets\app.ico"; DestDir: "{app}"; DestName: "LuminaSync.ico"; Flags: ignoreversion
Source: "cache\{#MyPythonInstaller}"; DestDir: "{app}\prereq"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\LuminaSync.ico"; Comment: "Open Lumina Sync in your browser"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\LuminaSync.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\install_runtime.cmd"; WorkingDir: "{app}"; Description: "Install Python packages now (first-time setup)"; Flags: waituntilterminated; Tasks: runtime
Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Description: "Start {#MyAppName}"; Flags: nowait postinstall skipifsilent; Tasks: launch

[UninstallDelete]
; Remove the Python environment and caches. The data folder (your projects) is kept.
Type: filesandordirs; Name: "{app}\.venv"
Type: filesandordirs; Name: "{app}\backend\app\__pycache__"
Type: filesandordirs; Name: "{app}\prereq"

[Code]
function InitializeSetup(): Boolean;
begin
  Result := True;
end;
