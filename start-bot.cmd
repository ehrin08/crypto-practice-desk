@echo off
title Crypto practice bot
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo The bot needs Node.js. Install the LTS version from https://nodejs.org, then try again.
  pause
  exit /b 1
)
node bot\server.js %*
if errorlevel 1 pause
