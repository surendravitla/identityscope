@echo off
title ISC Reports
echo Starting ISC Reports...
echo Keep this window open while you use the reports. Close it to stop.
echo.
call isc-reports ui
if errorlevel 1 (
  echo.
  echo ISC Reports could not start. Is it installed? Run: npm install -g isc-reports-VERSION.tgz
  pause
)
