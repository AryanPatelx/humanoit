# One-time setup for the trial app: a first launch that saves the prepared skin, then closes. Safe to close and run again.
if(!$env:HUMANOIT_HOME){ throw 'Set HUMANOIT_HOME first.' }
$dir=$PSScriptRoot
Start-Process -Wait -FilePath (Join-Path $dir 'node_modules\electron\dist\electron.exe') -ArgumentList "`"$dir`"",'--prepare'
Get-Content (Join-Path $dir 'launch-times.log') -Tail 1
