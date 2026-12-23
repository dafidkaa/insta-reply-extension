# Create a local launcher beside the unpacked extension, outside tracked files.
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $PSScriptRoot).Parent.FullName
$python = python -c "import sys; print(sys.executable)"
$pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
if (!(Test-Path -LiteralPath $pythonw)) { throw 'Install Python for Windows with pythonw.exe' }
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$link = Join-Path $dist 'Open ReplyDesk.lnk'
$shell = New-Object -ComObject WScript.Shell
$launcher = $shell.CreateShortcut($link)
$launcher.TargetPath = $pythonw
$launcher.Arguments = '"' + (Join-Path $PSScriptRoot 'desktop.py') + '"'
$launcher.WorkingDirectory = $root
$launcher.Description = 'Start or reopen the private local ReplyDesk dashboard'
$launcher.Save()
$link
