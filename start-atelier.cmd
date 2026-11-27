@echo off
chcp 65001 >nul
setlocal

if /i "%~1"=="--silent" (
  shift
  if exist "%~dp0start-atelier-silent.vbs" (
    "%SystemRoot%\System32\wscript.exe" //B //NoLogo "%~dp0start-atelier-silent.vbs"
    exit /b 0
  )
)

echo ====================================================================
echo   Antigravity Atelier - Interactive Desktop Daemon ^& Config Studio
echo   Starting on http://127.0.0.1:19420 (single-instance protected)
echo   Interactive Windows session enables exact Wallpaper Engine capture!
echo   Tip: Use start-atelier-silent.vbs or "npm run autostart:install"
echo        for silent background auto-start on Windows login.
echo ====================================================================
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH. Please install Node.js 22+ and retry.
  pause
  exit /b 1
)
node "%~dp0cli\studio.mjs" %*
if errorlevel 1 (
  echo.
  echo [Atelier] Process exited with error %ERRORLEVEL%.
  pause
)
endlocal
