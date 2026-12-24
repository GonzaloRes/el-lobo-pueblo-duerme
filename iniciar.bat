@echo off
chcp 65001 >nul
title El Lobo - El Pueblo Duerme (organizador)
cd /d "%~dp0"
if not exist node_modules (
  echo Primera vez: instalando lo necesario...
  call npm.cmd install
)
echo.
echo  Abriendo la pantalla del organizador...
echo  Los moviles pueden entrar con el codigo QR de esa pantalla.
echo  No cierres esta ventana mientras jugueis.
echo.
start "" http://localhost:3001/organizador
node server.js
pause
