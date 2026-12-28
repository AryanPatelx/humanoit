# .\desktop\sample.ps1 : 3 rounds of first and repeat launch, app and Edge in alternating order, then the app with only its shader cache deleted. 4 logical CPUs.
$root=Split-Path $PSScriptRoot
$data=Join-Path $PSScriptRoot 'data'
if(!$env:HUMANOIT_HOME){ throw 'Set HUMANOIT_HOME first.' }
(Get-Process -Id $PID).ProcessorAffinity=[IntPtr]85
Set-Location $root
function Get-Load { "load: cpu $((Get-CimInstance Win32_Processor).LoadPercentage)% gpu $(nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader) at $(Get-Date -Format HH:mm:ss)" }
nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
foreach($i in 1..3){
  $order= if($i % 2){'app','edge'}else{'edge','app'}
  foreach($where in $order){
    $p=Join-Path $data "$where-$i"
    foreach($state in 'first','repeat'){ Get-Load; if($where -eq 'edge'){ node desktop/measure.mjs "$state$i" $p edge }else{ node desktop/measure.mjs "$state$i" $p } }
  }
}
Remove-Item -Recurse -Force (Join-Path $data 'app-3\GPUCache') -Confirm:$false
Get-Load; node desktop/measure.mjs noshadercache (Join-Path $data 'app-3')
