$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetBat = Join-Path $ScriptDir "Start-Jarvis.bat"
$RepoDir = Split-Path -Parent $ScriptDir
$Desktop = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $Desktop "자비스 허브.lnk"

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $TargetBat
$Shortcut.WorkingDirectory = $RepoDir
$Shortcut.WindowStyle = 7
$Shortcut.Description = "자비스 허브 (시장 · 보드 · MyInvest · Synapse)"
$Shortcut.Save()

Write-Host "바탕화면 바로가기 생성 완료: $ShortcutPath" -ForegroundColor Green
Write-Host "이제 바탕화면의 '자비스 허브' 아이콘을 더블클릭해 실행하세요!"
