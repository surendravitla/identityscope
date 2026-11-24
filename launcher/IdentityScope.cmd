@echo off
title IdentityScope
echo Starting IdentityScope...
echo Keep this window open while you use the reports. Close it to stop.
echo.
call identityscope ui
if errorlevel 1 (
  echo.
  echo IdentityScope could not start. Is it installed? Run: npm install -g identityscope-VERSION.tgz
  pause
)
