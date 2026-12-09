@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title SECTOR ZERO - Tactical 3D FPS Server

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found in PATH. Please install Node.js 18+ first.
  pause
  exit /b 1
)

if not exist "node_modules\ws" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set "PORT=3000"
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo [INFO] Port %PORT% is already in use. Switching to port 3001...
  set "PORT=3001"
)

echo.
echo ========================================================
echo   SECTOR ZERO - Tactical 3D FPS (5 Maps, 8 Weapons)
echo   Server URL : http://localhost:%PORT%
echo   Press Ctrl+C or close this window to stop the server.
echo ========================================================
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:%PORT%"
node server\server.js

if errorlevel 1 (
  echo.
  echo [ERROR] Server exited with an error on port %PORT%.
  pause
)
