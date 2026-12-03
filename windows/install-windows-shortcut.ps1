$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetBat = Join-Path $ScriptDir "Start-Jarvis.bat"
$IconPath = Join-Path $ScriptDir "jarvis-hub.ico"
$RepoDir = Split-Path -Parent $ScriptDir
$Desktop = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $Desktop "Jarvis Hub.lnk"

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $TargetBat
$Shortcut.WorkingDirectory = $RepoDir
$Shortcut.WindowStyle = 7
if (Test-Path $IconPath) {
  $Shortcut.IconLocation = "$IconPath,0"
}
$Shortcut.Description = "Jarvis Hub (Market, Board, MyInvest, Synapse)"
$Shortcut.Save()

Write-Host "Created Desktop shortcut with icon: $ShortcutPath" -ForegroundColor Green
Write-Host "Double-click 'Jarvis Hub' on your Desktop to launch."
