@echo off
setlocal EnableExtensions
title Antigravity Enhanced - One-Click Installer

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not exist "%SCRIPT_DIR%\install.ps1" (
  echo [ERROR] Could not find install.ps1 next to install.cmd.
  echo         Expected: "%SCRIPT_DIR%\install.ps1"
  pause
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\install.ps1" -LocalDir "%SCRIPT_DIR%" %*
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
  echo [Antigravity Enhanced] Installer exited with code %EXIT_CODE%.
) else (
  echo [Antigravity Enhanced] Installation finished successfully.
)

echo %* | findstr /i "\-Silent" >nul
if errorlevel 1 (
  pause
)

endlocal & exit /b %EXIT_CODE%
