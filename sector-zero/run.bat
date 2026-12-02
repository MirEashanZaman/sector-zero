@echo off
setlocal
cd /d "%~dp0"
title SECTOR ZERO - 3D Action PvP Server

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found in PATH. Please install Node.js first.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo.
echo Starting SECTOR ZERO PvP Server on http://localhost:3000 ...
echo Press Ctrl+C or close this window to stop the server.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"
node server\server.js

if errorlevel 1 (
  echo.
  echo [ERROR] Server exited with an error (is port 3000 already in use?).
  pause
)
