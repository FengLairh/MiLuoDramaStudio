@echo off
setlocal
if not defined MILUODRAMA_MODEL_DIR set "MILUODRAMA_MODEL_DIR=%~dp0model"
for /f "delims=" %%I in ('dir /b /a:-d /o:-d "%~dp0dist\windows-electron\MiLuoDramaStudio-Portable-*.exe" 2^>nul') do (
    start "" "%~dp0dist\windows-electron\%%I" --data-dir "%~dp0data"
    exit /b 0
)
if exist "%~dp0dist\windows-electron\win-unpacked\MiLuoDramaStudio.exe" (
    start "" "%~dp0dist\windows-electron\win-unpacked\MiLuoDramaStudio.exe" --data-dir "%~dp0data"
    exit /b 0
)
echo No Windows build found. Run Build-Windows.ps1 first.
pause
exit /b 1
