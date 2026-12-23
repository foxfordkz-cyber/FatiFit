@echo off
chcp 65001 >nul
title FatiFit
cd /d "%~dp0"
node\node.exe server\studio.ts
if errorlevel 1 pause
