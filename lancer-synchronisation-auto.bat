@echo off
cd /d "%~dp0"
echo Demarrage de la synchronisation automatique avec GitHub...
echo Laisse cette fenetre ouverte pendant que tu travailles.
echo Ferme la fenetre (ou Ctrl+C) pour arreter.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0auto-sync-watcher.ps1"
pause
