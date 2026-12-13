@echo off
rem Creates the "Yolka" shortcut on the Desktop (double-click this file).
set "YB=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:YB,[Text.Encoding]::UTF8); $m=[regex]::Match($t,'(?ms)^::PS::\r?\n(.*?)^::PS::'); iex $m.Groups[1].Value"
exit /b
::PS::
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
try {
  $t = [IO.File]::ReadAllText($env:YB, [Text.Encoding]::UTF8)
  $dir = Join-Path $env:LOCALAPPDATA 'Yolka'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $iconPath = Join-Path $dir 'yolka.ico'
  $folder = Split-Path -Parent $env:YB
  Copy-Item -Force (Join-Path $folder 'assets\yolka.ico') $iconPath
  $url = ([Uri](Join-Path $folder 'index.html')).AbsoluteUri

  # браузер: Chrome, если есть, иначе Edge (он есть на любом Windows 10/11)
  $cands = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
  $browser = $cands | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $browser) { throw 'Не найден Chrome или Edge. Установите один из них.' }
  $ws = New-Object -ComObject WScript.Shell
  function Make($path) {
    $s = $ws.CreateShortcut($path)
    $s.TargetPath = $browser
    $s.Arguments = "--app=$url --start-fullscreen"
    $s.IconLocation = $iconPath
    $s.Description = 'Ёлка из детских рисунков'
    $s.Save()
  }
  Make (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ёлка.lnk')
  Make (Join-Path ([Environment]::GetFolderPath('Programs')) 'Ёлка.lnk')
  [Windows.Forms.MessageBox]::Show("Готово! На рабочем столе появился ярлык «Ёлка».`nНажмите на него, и ёлка откроется на весь экран.", 'Ёлка', 'OK', 'Information') | Out-Null
} catch {
  [Windows.Forms.MessageBox]::Show("Не получилось создать ярлык:`n" + $_.Exception.Message, 'Ёлка', 'OK', 'Error') | Out-Null
}

::PS::
