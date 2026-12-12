@echo off
rem JR and Co. "Open in Wilcom" link setup (one time per computer, no admin needed).
rem Makes links like jrco://open/1807 open G:\My Drive\Orders\1807\1807_draft.EMB in EmbroideryStudio.

set "JRCO_DIR=%LOCALAPPDATA%\JRCO"
if not exist "%JRCO_DIR%" mkdir "%JRCO_DIR%"
set "PS1=%JRCO_DIR%\jrco-open.ps1"

> "%PS1%" echo param([string]$u)
>> "%PS1%" echo $m = [regex]::Match([string]$u, '^^jrco://open/(\d{1,6})/?$', 'IgnoreCase')
>> "%PS1%" echo if (-not $m.Success) { exit 1 }
>> "%PS1%" echo $n = $m.Groups[1].Value
>> "%PS1%" echo $dir = Join-Path 'G:\My Drive\Orders' $n
>> "%PS1%" echo $f = Join-Path $dir ($n + '_draft.EMB')
>> "%PS1%" echo if (Test-Path -LiteralPath $f) { Start-Process -FilePath $f; exit 0 }
>> "%PS1%" echo Add-Type -AssemblyName PresentationFramework
>> "%PS1%" echo if (Test-Path -LiteralPath $dir) { [void][System.Windows.MessageBox]::Show('No draft EMB in order ' + $n + '. Opening the folder.', 'JR and Co'); Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $dir + '"'); exit 0 }
>> "%PS1%" echo [void][System.Windows.MessageBox]::Show('Could not find ' + $f + '. Is Google Drive running on this computer?', 'JR and Co')

reg add "HKCU\Software\Classes\jrco" /ve /d "URL:JR and Co Wilcom link" /f >nul
reg add "HKCU\Software\Classes\jrco" /v "URL Protocol" /d "" /f >nul
reg add "HKCU\Software\Classes\jrco\shell\open\command" /ve /d "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%PS1%\" \"%%1\"" /f >nul

echo.
echo  Done. "Open in Wilcom" buttons in the scheduler now open drafts on this computer.
echo  The first time, Chrome asks to open the link: tick "Always allow" and click Open.
echo.
pause
