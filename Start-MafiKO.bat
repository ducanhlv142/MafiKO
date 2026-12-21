@echo off
setlocal DisableDelayedExpansion
title MafiKO - Personal Finance
set "MODE=start"
if not "%~2"=="" goto :usage
if "%~1"=="" goto :launch
if /i "%~1"=="--check" (
    set "MODE=check"
    goto :launch
)
if /i "%~1"=="--ai" (
    set "MODE=ai"
    goto :launch
)
goto :usage

:launch
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-mafiko.ps1" -Mode %MODE%
set "RESULT=%ERRORLEVEL%"
if "%RESULT%"=="0" exit /b 0
echo.
echo MafiKO could not start. Read the error above.
echo Do not clear browser data or delete finance databases.
if /i not "%MODE%"=="check" pause
exit /b %RESULT%

:usage
echo Usage: Start-MafiKO.bat [--check ^| --ai]
exit /b 2
