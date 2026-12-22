@echo off
rem Dubbelklik hierop om je muziekaccounts uit Buffer te koppelen (stap 5 in docs/installatie.md).
chcp 65001 >nul
title Muziekaccounts koppelen
node "%~dp0bode\bode.mjs" --koppel
echo.
pause
