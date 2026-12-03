@echo off
setlocal

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_DIR=%%~fI"
set "PORT=5290"
set "URL=http://localhost:%PORT%"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Please install LTS from https://nodejs.org
  pause
  exit /b 1
)

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/ping' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
  start "" "%URL%"
  exit /b 0
)

powershell -NoProfile -Command "Start-Process -FilePath 'node' -ArgumentList @('%REPO_DIR%\server\index.mjs') -WorkingDirectory '%REPO_DIR%' -WindowStyle Hidden"

powershell -NoProfile -Command "for ($i=0; $i -lt 25; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/ping' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 400 }; exit 1"
if errorlevel 1 (
  echo [ERROR] Jarvis Hub server did not respond on %URL%.
  echo Running foreground test so you can see any error:
  node "%REPO_DIR%\server\index.mjs"
  pause
  exit /b 1
)

start "" "%URL%"
exit /b 0
