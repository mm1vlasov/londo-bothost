@echo off
setlocal
powershell.exe -NoLogo -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%~dp0FamQ-Test.ps1" %*
set "famqExit=%ERRORLEVEL%"
if not "%famqExit%"=="0" pause
exit /b %famqExit%
