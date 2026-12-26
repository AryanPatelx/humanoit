#Requires -Version 7.2
# Offline regression. -Samples emits paired text for a local tokenizer.
param([switch]$Samples)
$ErrorActionPreference = 'Stop'
$gate = '- [x] 8. **Integrity** - NO-GO independent review pending'
$pr = [ordered]@{
    headRefOid = 'a' * 40
    baseRefOid = 'b' * 40
    isDraft = $true
    mergeable = 'MERGEABLE'
    reviewDecision = 'CHANGES_REQUESTED'
    body = "## Test history`n" + ((1..30 | ForEach-Object { "Earlier run $_ passed." }) -join "`n") + "`n## Review gate`n$gate"
}
$messages = @('issue: verify cleanup', 'review: changes requested', 'inline: fix cancellation')
$diagnostics = 1..60 | ForEach-Object { "src/module.ts:$_ TS2322 wrong type at field $_" }
$fixtureLog = $diagnostics | ForEach-Object { "Public tests`tLanguage check`t2026-01-01T00:00:00.000Z $_" }
$link = 'https://github.com/aravind598/humanoit/actions/runs/123/job/456'

# Shadow gh only in this script. Any unexpected invocation fails the fixture.
function gh {
    Set-Variable LASTEXITCODE 0 -Scope 1
    $command = $args -join ' '
    switch -Wildcard ($command) {
        'pr view *' { $pr | ConvertTo-Json -Compress }
        'api --paginate *issues/17/comments *' { $messages[0] }
        'api --paginate *pulls/17/reviews *' { $messages[1] }
        'api --paginate *pulls/17/comments *' { $messages[2] }
        'pr checks *' {
            if ($args -contains '--json') {
                if ($failed) { ConvertTo-Json -InputObject @(@{bucket='fail'; link=$link}) -Compress }
                else { '[{"bucket":"pass"}]' }
            } elseif ($plainFailure) {
                Set-Variable LASTEXITCODE 1 -Scope 1
                'CI failed'
            } else { 'CI passed' }
        }
        'run view 123 *' { @{headSha=$runHead; attempt=1; jobs=@(@{databaseId=$jobId})} | ConvertTo-Json -Compress }
        'run view --job 456 *--log-failed' { if (!$fallback) { $fixtureLog } }
        'run view --job 456 *--log' { if (!$empty) { $fixtureLog } }
        default { throw "Unexpected call $command" }
    }
}

function Assert-Blocked([string]$pattern) {
    try {
        & "$PSScriptRoot/review.ps1" 17 | Out-Null
    } catch {
        if ($_.Exception.Message -like $pattern) { return }
        throw
    }
    throw "Missing rejection: $pattern"
}

$plainFailure = $false
$jobId = 456
$fallback = $false
$empty = $false
$runHead = $pr.headRefOid
$failed = $false
$refresh = & "$PSScriptRoot/review.ps1" 17
if ($LASTEXITCODE -ne 0 -or $refresh -cnotcontains $gate) { throw 'Lost the review blocker' }
foreach ($message in $messages) {
    if ($refresh -cnotcontains $message) { throw 'Lost a comment' }
}
$failed = $true
Assert-Blocked 'Checks changed*'
$plainFailure = $true
$failed = $false
Assert-Blocked 'Checks changed*'
$failed = $true
$jobId = 987
Assert-Blocked 'Stale job*'
$jobId = 456
$report = & "$PSScriptRoot/review.ps1" 17
if ($LASTEXITCODE -ne 1) { throw 'Lost the failure exit' }
$start = [array]::IndexOf($report, "Public tests`tLanguage check")
if ($start -lt 0 -or ($report[($start + 1)..($report.Count - 1)] -join "`n") -cne ($diagnostics -join "`n")) {
    throw 'Diagnostic payload changed'
}
$fallback = $true
$retry = & "$PSScriptRoot/review.ps1" 17
if ($LASTEXITCODE -ne 1 -or ($retry -join "`n") -cne ($report -join "`n")) { throw 'Full log fallback failed' }
$empty = $true
Assert-Blocked 'No log for failed job *'
$runHead = 'c' * 40
Assert-Blocked 'Stale run *'
if ($Samples) {
    $full = @(($pr | ConvertTo-Json -Compress)) + $messages
    [ordered]@{
        refreshBefore = ($full + 'CI passed') -join "`n"
        refreshAfter = $refresh -join "`n"
        failureBefore = ($full + 'CI failed' + $fixtureLog) -join "`n"
        failureAfter = $report -join "`n"
    } | ConvertTo-Json -Compress
} else { 'Blocked review, comments, failed diagnostics, exit status, full fallback, missing log, check races, stale job and head passed.' }
exit 0
