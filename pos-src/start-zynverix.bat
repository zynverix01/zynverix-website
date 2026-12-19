@echo off
title Zynverix POS
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22 or newer is needed: https://nodejs.org & pause & exit /b 1)
if not exist node_modules\express call npm install --omit=dev
start "" http://localhost:4000
node --no-warnings server.js
pause
