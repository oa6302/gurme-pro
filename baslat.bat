@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Once Node.js 22 veya ustunu kurun: https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm ci || (pause & exit /b 1)
set GP_DEMO=1
if not exist .data call npm run demo || (pause & exit /b 1)
if not exist .next\BUILD_ID call npm run build || (pause & exit /b 1)
echo.
echo Adres: http://localhost:3000
start "" /min cmd /c "timeout /t 4 >nul & start http://localhost:3000"
call npm start
pause
