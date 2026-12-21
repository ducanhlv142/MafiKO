@echo off
setlocal
title MafiKO - Personal Finance
cd /d "%~dp0" || goto :failed
echo.
echo ===========================================
echo   MafiKO - Personal Finance Workspace
echo ===========================================
echo.
where node.exe >nul 2>&1 || goto :missing
where npm.cmd >nul 2>&1 || goto :missing
if not "%~2"=="" goto :usage
if not "%~1"=="" if /i not "%~1"=="--ai" if /i not "%~1"=="--check" goto :usage
node scripts\check-runtime.mjs
if errorlevel 1 goto :failed
if not exist "package-lock.json" goto :failed
if not exist "node_modules\.bin\tsc.cmd" goto :install
if not exist "node_modules\exceljs\dist\exceljs.min.js" goto :install
if not exist "node_modules\.mafiko-lock.json" goto :install
fc /b "package-lock.json" "node_modules\.mafiko-lock.json" >nul 2>&1
if errorlevel 1 goto :install
goto :build

:install
echo [1/3] Installing locked dependencies...
call npm.cmd ci --include=dev
if errorlevel 1 goto :failed
copy /y "package-lock.json" "node_modules\.mafiko-lock.json" >nul
if errorlevel 1 goto :failed

:build
echo [2/3] Building application...
call npm.cmd run build
if errorlevel 1 goto :failed
if /i "%~1"=="--check" exit /b 0
echo [3/3] Starting MafiKO at http://127.0.0.1:8000
echo Keep this window open. Press Ctrl+C to stop.
set "PORT=8000"
set "AI_FLAG="
if /i "%~1"=="--ai" set "AI_FLAG=--experimental-ai"
node scripts\serve.mjs --open %AI_FLAG%
if errorlevel 1 goto :failed
exit /b 0

:usage
echo Usage: Start-MafiKO.bat [--check ^| --ai]
exit /b 2

:missing
echo Node.js and npm are required. Install Node.js 22 LTS (22.13+) or 24 LTS from https://nodejs.org/
goto :failed

:failed
echo.
echo MafiKO could not start. Read the error above.
echo Do not clear browser data. If port 8000 is in use, stop the old server first.
if /i not "%~1"=="--check" pause
exit /b 1
