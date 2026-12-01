@echo off
setlocal
if not defined MILUODRAMA_MODEL_DIR set "MILUODRAMA_MODEL_DIR=%~dp0model"
if exist "%~dp0dist\windows-electron\win-unpacked\MiLuoDramaStudio.exe" (
    start "" "%~dp0dist\windows-electron\win-unpacked\MiLuoDramaStudio.exe" --data-dir "%~dp0data"
    exit /b 0
)
echo No Windows build found. Run Build-Windows.ps1 first.
pause
exit /b 1
