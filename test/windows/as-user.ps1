# Runs real-codex.mjs as an ordinary user that is made for it. Only on a
# computer that is thrown away afterwards, such as GitHub's.
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Only for a computer of GitHub' }
$word = ConvertTo-SecureString ([guid]::NewGuid().ToString() + 'aA1!') -AsPlainText -Force
New-LocalUser -Name 'ordinary' -Password $word | Out-Null
Add-LocalGroupMember -Group 'Users' -Member 'ordinary'
$work = 'C:\trial'
New-Item -ItemType Directory $work | Out-Null
Copy-Item -Recurse .agents, .claude-plugin, teamies, test "$work"
# Most people have only Windows' own PowerShell 5, and Codex prefers a newer one.
Rename-Item "$env:ProgramFiles\PowerShell\7\pwsh.exe" 'set-aside.exe'
$node = Split-Path (Get-Command node.exe).Source
$codex = Split-Path (Get-Command codex.cmd).Source
Copy-Item -Recurse $node "$work\node"
Copy-Item -Recurse $codex "$work\npm"
icacls $work /grant 'ordinary:(OI)(CI)F' /T /Q | Out-Null
Set-Content "$work\run.cmd" @"
@echo off
set PATH=$work\node;$work\npm;%SystemRoot%\System32;%SystemRoot%\System32\WindowsPowerShell\v1.0
set USERPROFILE=$work\person
set APPDATA=$work\person\AppData\Roaming
set LOCALAPPDATA=$work\person\AppData\Local
set TEMP=$work\person\AppData\Local\Temp
set TMP=%TEMP%
mkdir %APPDATA% %TEMP%
cd /d $work
node test\windows\real-codex.mjs server > out.txt 2>&1
>code.part echo %ERRORLEVEL%
ren code.part code.txt
"@
Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" -ArgumentList '/d', '/c', "$work\run.cmd" -WorkingDirectory $work -LoadUserProfile -Credential (New-Object PSCredential 'ordinary', $word)
$end = (Get-Date).AddMinutes(14)
while (-not (Test-Path "$work\code.txt") -and (Get-Date) -lt $end) { Start-Sleep 2 }
Get-Content "$work\out.txt" -Encoding utf8
if (-not (Test-Path "$work\code.txt")) { throw 'It took too long' }
exit [int](Get-Content "$work\code.txt")
