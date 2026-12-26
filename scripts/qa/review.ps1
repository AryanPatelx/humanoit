#Requires -Version 7.2
# Read-only triage for this repository. The exit code belongs to gh pr checks.
param([Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$PullRequest)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$repo = 'aravind598/humanoit'

function Read-GitHub {
    $result = gh @args
    if ($LASTEXITCODE) { throw "Incomplete GitHub response (exit $LASTEXITCODE). Inspect the PR directly." }
    $result
}

$fields = 'headRefOid,baseRefOid,isDraft,mergeable,reviewDecision,body'
$pr = Read-GitHub pr view $PullRequest -R $repo --json $fields | ConvertFrom-Json
$pr | Select-Object headRefOid,baseRefOid,isDraft,mergeable,reviewDecision | ConvertTo-Json -Compress
$gate = $pr.body -split '(?m)^## Review gate\s*$', 2
if ($gate.Count -eq 2) { $gate[1].Trim() } else { 'Missing gate. Read the full PR.' }

# Review text can change without a new commit. Include every page and preserve links.
foreach ($resource in "issues/$PullRequest/comments", "pulls/$PullRequest/reviews", "pulls/$PullRequest/comments") {
    Read-GitHub api --paginate "repos/$repo/$resource" --jq '.[] | [.html_url,.user.login,.state,.path,.line,.body] | @json'
}

# JSON mode can exit zero on failed checks. Only use it to locate failed jobs.
gh pr checks $PullRequest -R $repo
$status = $LASTEXITCODE
$checks = Read-GitHub pr checks $PullRequest -R $repo --json 'bucket,link,name' | ConvertFrom-Json
# The two calls can straddle a rerun even if neither branch moved.
$buckets = @($checks.bucket)
$expected = if ($buckets -contains 'fail' -or $buckets -contains 'cancel') { 1 }
            elseif ($buckets -contains 'pending') { 8 }
            else { 0 }
if (!$checks -or $status -ne $expected) { throw 'Checks changed or are unavailable. Refresh the PR.' }
foreach ($check in $checks) {
    if ($check.bucket -ne 'fail') { continue }
    if ($check.link -notmatch '^https://github\.com/aravind598/humanoit/actions/runs/([0-9]+)/job/([0-9]+)$') {
        "Inspect external failure manually: $($check.name)"
        continue
    }
    $run, $job = $Matches[1], $Matches[2]
    $info = Read-GitHub run view $run -R $repo --json 'headSha,attempt,jobs' | ConvertFrom-Json
    if ($info.headSha -ne $pr.headRefOid) { throw "Stale run $run. Refresh checks." }
    if ([string[]]$info.jobs.databaseId -notcontains $job) {
        throw "Stale job $job for run $run. Refresh checks."
    }
    "Run $run attempt $($info.attempt) job $job"
    $log = Read-GitHub run view --job $job -R $repo --log-failed
    if (!$log) { $log = Read-GitHub run view --job $job -R $repo --log }
    if (!$log) { throw "No log for failed job $job" }
    # Retain every payload in order. Only remove a repeated runner prefix within a step.
    $lastStep = $null
    foreach ($line in $log) {
        if ($line -match '^([^\t]+\t[^\t]+)\t\uFEFF?\d{4}-\d\d-\d\dT[0-9:.]+Z (.*)$') {
            if ($lastStep -cne $Matches[1]) {
                $lastStep = $Matches[1]
                $lastStep
            }
            $Matches[2]
        } else { $line }
    }
}
$end = Read-GitHub pr view $PullRequest -R $repo --json 'headRefOid,baseRefOid' | ConvertFrom-Json
if ($end.headRefOid -ne $pr.headRefOid -or $end.baseRefOid -ne $pr.baseRefOid) {
    throw 'PR comparison changed. Refresh the evidence.'
}
exit $status
