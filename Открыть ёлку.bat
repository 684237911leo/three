@echo off
rem Opens the tree (index.html from this folder) in Chrome or Edge
rem as a separate full-screen window without the address bar.
rem If neither is found, opens index.html in the default browser.
setlocal
set "F=%~dp0index.html"
set "U=file:///%F:\=/%"
set "B="
for %%P in ("%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe") do (
  if not defined B if exist %%P set "B=%%~P"
)
if defined B (
  start "" "%B%" --app="%U%" --start-fullscreen
) else (
  start "" "%F%"
)
