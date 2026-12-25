@echo off
title PRAVIX - Build and Publish GitHub Release
cd /d "%~dp0"

node scripts\release-github.mjs
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Release process failed!
    pause
    exit /b %ERRORLEVEL%
)

echo.
pause
