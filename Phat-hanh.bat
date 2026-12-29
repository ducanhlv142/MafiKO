@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title MafiKO - Phat hanh web
set "MODE=publish"
if /i "%~1"=="--kiem-tra" set "MODE=check"
cd /d "%~dp0"
if errorlevel 1 goto :missing
if not exist "%~dp0scripts\phat-hanh.ps1" goto :missing
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\phat-hanh.ps1" -Mode %MODE%
set "RESULT=%ERRORLEVEL%"
goto :end

:missing
echo Khong tim thay du cac tep cua MafiKO.
echo Hay de Phat-hanh.bat trong thu muc goc cua du an, dung chay tu trong tep ZIP.
set "RESULT=1"

:end
if "%MODE%"=="check" exit /b %RESULT%
echo.
echo Bam phim bat ky de dong cua so nay.
pause >nul
exit /b %RESULT%
