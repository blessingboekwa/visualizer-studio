@echo off
rem Dubbelklik hierop om in te loggen, zodat je volgers in de app komen (stap 5b in docs/installatie.md).
chcp 65001 >nul
title Volgers koppelen
node "%~dp0bode\bode.mjs" --koppel-volgers
echo.
pause
