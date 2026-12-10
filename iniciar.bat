@echo off
title Gestion General - Servidor Local
cd /d "%~dp0"
echo Iniciando Gestion General...
echo.
start "" "http://localhost:3000"
node --no-warnings server.js
pause
