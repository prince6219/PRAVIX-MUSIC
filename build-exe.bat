@echo off
title PRAVIX - Build Windows EXE
cd /d "%~dp0"

echo ==================================================
echo   PRAVIX MUSIC - Building Windows Installer (.exe)
echo ==================================================
echo.

echo [1/3] Closing any running Pravix processes...
taskkill /F /IM Pravix.exe >nul 2>&1

echo [2/3] Building app and NSIS installer (npm run dist:win)...
call npm run dist:win
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Build failed! Check the errors above.
    pause
    exit /b %ERRORLEVEL%
)

echo.
echo [3/3] Build Successful!
echo Installer location: %~dp0release\Pravix-Setup.exe
echo Metadata location:  %~dp0release\latest.yml
echo.
explorer "%~dp0release"
pause
