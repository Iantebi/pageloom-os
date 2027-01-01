# Read-only PageLoom security status (docs/SECURITY-POLICY.md). Changes nothing in any cloud, repository or app.
# Needs: gcloud and gh, signed in. Writes a dated report into -OutDir (keep it outside every repository).
# Exit code 1 when any check is FAIL. A check that cannot be read is FAIL, never PASS.
param([Parameter(Mandatory = $true)][string]$OutDir)
$ErrorActionPreference = "Continue"
$env:CLOUDSDK_CORE_DISABLE_PROMPTS = "1"
New-Item -ItemType Directory -Force $OutDir -ErrorAction Stop | Out-Null
if (git -C $OutDir rev-parse --is-inside-work-tree 2>$null) { throw "OutDir is inside a git repository" }

# Private lists in OutDir, one entry per line: sites.txt (client site hosts) and backup-repos.txt (expected backups).
$hostFile = Join-Path $OutDir "sites.txt"
$extraHosts = @(); $badHosts = 0
if (Test-Path $hostFile) {
  $all = @(Get-Content $hostFile | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  $extraHosts = @($all | Where-Object { $_ -match "^[a-z0-9.-]+$" }); $badHosts = $all.Count - $extraHosts.Count
}

$projects = @{
  # Cloud Run services that are meant to be reachable without Google authentication.
  "pageloom-os-production" = @("discoverystoragegateway")
  "pageloom-portal-prod"   = @("portal-api", "review-gate")
}
$jobs = @()
foreach ($p in $projects.Keys) {
  $jobs += Start-Job -ArgumentList $p, $projects[$p] -ScriptBlock {
    param($p, $publicOk)
    $env:CLOUDSDK_CORE_DISABLE_PROMPTS = "1"; $env:GOOGLE_CLOUD_QUOTA_PROJECT = $p
    function Out-Check($ok, $name, $detail) { "{0}|{1}: {2}|{3}" -f $(if ($ok) { "PASS" } else { "FAIL" }), $p, $name, $detail }

    $svcs = @(gcloud run services list --project $p --format="value(metadata.name,metadata.labels.'cloud.googleapis.com/location')" 2>$null)
    $svcsRead = $LASTEXITCODE -eq 0; $public = @(); $unread = @()
    foreach ($l in $svcs) {
      $n, $reg = $l -split "`t"
      $pol = gcloud run services get-iam-policy $n --region $reg --project $p --format=json 2>$null | Out-String
      if (-not $pol) { $unread += $n; continue }
      $svc = gcloud run services describe $n --region $reg --project $p --format=json 2>$null | Out-String
      if (-not $svc) { $unread += $n; continue }
      if ($pol -match "allUsers|allAuthenticatedUsers" -or $svc -match '"run.googleapis.com/invoker-iam-disabled":\s*"true"') { $public += $n }
    }
    $unexpected = @($public | Where-Object { $publicOk -notcontains $_ })
    Out-Check ($svcsRead -and $svcs.Count -gt 0 -and !$unexpected -and !$unread) "public services" ("unexpected=[$($unexpected -join ',')] unread=[$($unread -join ',')] total=$($svcs.Count)")

    $sas = @(gcloud iam service-accounts list --project $p --format="value(email)" 2>$null)
    $listed = $LASTEXITCODE -eq 0; $keyed = 0; $notRead = 0
    foreach ($sa in $sas) {
      $keys = @(gcloud iam service-accounts keys list --iam-account $sa --project $p --managed-by=user --format="value(name)" 2>$null)
      if ($LASTEXITCODE -ne 0) { $notRead++ } elseif ($keys.Count) { $keyed++ }
    }
    Out-Check ($listed -and $sas.Count -gt 0 -and !$keyed -and !$notRead) "service account keys" "user-managed keys on $keyed of $($sas.Count) accounts, unread: $notRead"

    $jobsList = @(gcloud scheduler jobs list --location europe-west1 --project $p --format="value(name.basename(),state)" 2>$null)
    $jobsRead = $LASTEXITCODE -eq 0
    $off = @($jobsList | Where-Object { $_ -notmatch "ENABLED" })
    Out-Check ($jobsRead -and $jobsList.Count -gt 0 -and !$off) "scheduled jobs enabled (europe-west1)" "$($jobsList.Count) jobs, not enabled: $($off.Count)"

    $del = gcloud firestore databases describe --database="(default)" --project $p --format="value(deleteProtectionState)" 2>$null
    Out-Check ($del -eq "DELETE_PROTECTION_ENABLED") "database delete protection" "$del"

    try {
      $t = gcloud auth print-access-token 2>$null; $h = @{ Authorization = "Bearer $t"; "x-goog-user-project" = $p }
      $answer = Invoke-RestMethod "https://monitoring.googleapis.com/v3/projects/$p/alertPolicies?pageSize=500" -Headers $h -TimeoutSec 20 -ErrorAction Stop
      if ($answer.nextPageToken) { throw "list is incomplete" }
      $pol = @($answer.alertPolicies | Where-Object { $_ })  # an empty answer is zero policies, not one
      $bad = @($pol | Where-Object { -not $_.enabled -or -not $_.notificationChannels })
      Out-Check ($pol.Count -gt 0 -and !$bad) "alert policies" "$($pol.Count) policies, disabled or without channel: $($bad.Count)"
    } catch { Out-Check $false "alert policies" "could not read" }

    $errs = gcloud logging read "resource.type=cloud_run_revision AND severity>=ERROR" --freshness=24h --limit 20 --project $p --format="value(resource.labels.service_name)" 2>$null
    $n = @($errs).Count
    Out-Check ($LASTEXITCODE -eq 0 -and $n -eq 0) "errors in the last 24h" "$n entries $((@($errs) | Sort-Object -Unique) -join ',')"
  }
}

$jobs += Start-Job -ArgumentList (Join-Path $OutDir "backup-repos.txt"), (Join-Path $PSScriptRoot "code-alerts.mjs") -ScriptBlock {
  param($wantFile, $alertScript)
  function Out-Check($ok, $name, $detail) { "{0}|{1}|{2}" -f $(if ($ok) { "PASS" } else { "FAIL" }), $name, $detail }
  $repo = "Iantebi/pageloom-os"
  $raw = gh api "repos/$repo/dependabot/alerts?state=open&severity=high,critical&per_page=100" --paginate --jq '.[] | select(.dependency.scope != \"development\") | .dependency.manifest_path' 2>$null
  $read = $LASTEXITCODE -eq 0
  # The root, apps, functions and packages manifests belong to the retired OS and are not deployed.
  $live = @($raw | Where-Object { $_ -match "^(portal|backup-functions|discovery-storage-gateway)/" })
  Out-Check ($read -and !$live) "GitHub: high/critical dependency alerts in shipped dependencies" "$($live.Count) (all manifests, shipped: $(@($raw).Count))"
  $code = @(node $alertScript --counts 2>&1 | ForEach-Object { "$_" })
  $summary = @($code | Where-Object { $_ -match "^new=" }) -join ""
  # The summary line proves the script ran: an exit code alone can be left over from an earlier command.
  $codeOk = $LASTEXITCODE -eq 0 -and $summary -ne ""
  Out-Check $codeOk "GitHub: high/critical code scanning alerts" $(if ($summary) { $summary } else { "could not read" })
  $s = gh api "repos/$repo/secret-scanning/alerts?state=open" --jq length 2>$null
  Out-Check ($s -eq "0") "GitHub: open secret alerts" "$s"
  foreach ($w in "security.yml", "portal-health.yml", "ci.yml") {
    $run = gh run list -R $repo --workflow $w --branch main --limit 1 --json conclusion,createdAt 2>$null | ConvertFrom-Json
    $age = if ($run) { [int]((Get-Date).ToUniversalTime() - ([datetime]$run.createdAt).ToUniversalTime()).TotalHours } else { -1 }
    # ci.yml runs on changes only; the scheduled ones must have run recently.
    $ok = $run -and $run.conclusion -eq "success" -and ($w -eq "ci.yml" -or $age -le 36)
    Out-Check $ok "GitHub: last $w on main" $(if ($run) { "$($run.conclusion), ${age}h ago" } else { "no run found" })
  }
  $repos = @(gh repo list PageLoom-studio --limit 50 --json name --jq ".[].name" 2>$null)
  # The private list says which backups must exist, so a deleted or hidden repository cannot just drop out.
  $want = @(if (Test-Path $wantFile) { Get-Content $wantFile | ForEach-Object { $_.Trim() } | Where-Object { $_ } })
  $gone = @($want | Where-Object { $repos -notcontains $_ })
  Out-Check ($LASTEXITCODE -eq 0 -and $want.Count -gt 0 -and !$gone) "backup repositories listed" "$($repos.Count) listed, expected $($want.Count), missing: $($gone.Count)"
  foreach ($r in $repos) {
    $run = gh run list -R "PageLoom-studio/$r" --workflow "Daily Base44 source backup" --branch main --limit 1 --json conclusion,createdAt 2>$null | ConvertFrom-Json
    $ok = $run -and $run.conclusion -eq "success" -and ((Get-Date).ToUniversalTime() - ([datetime]$run.createdAt).ToUniversalTime()).TotalHours -le 36
    Out-Check $ok "backup: $r" $(if ($run) { "$($run.conclusion) $($run.createdAt)" } else { "no automated backup" })
  }
}

$siteCheck = Join-Path $PSScriptRoot "site-check.mjs"
$jobs += Start-Job -ArgumentList $siteCheck, $extraHosts -ScriptBlock {
  param($script, $extra)
  $hosts = @("pageloom.co.il", "portal.pageloom.co.il") + @($extra)
  node $script @hosts 2>&1 | ForEach-Object { if ("$_" -match "^(PASS|FAIL)\s+(\S+?):?(\s.*)?$") { "$($matches[1])|site: $($matches[2])|$($matches[3])" } else { "FAIL|site check|$_" } }
}

$jobs | Wait-Job -Timeout 150 | Out-Null
$lines = @()
foreach ($j in $jobs) {
  $lines += @(Receive-Job $j | ForEach-Object { "$_" } | Where-Object { $_ -match "^(PASS|FAIL)\|" })
  if ($j.State -ne "Completed") { $lines += "FAIL|check group $($j.Id)|did not finish in time" }
}
$jobs | Remove-Job -Force

# A check that produced no line is a failure, not a smaller total.
$expected = @(foreach ($p in $projects.Keys) { foreach ($n in "public services", "service account keys", "scheduled jobs enabled", "database delete protection", "alert policies", "errors in the last 24h") { "$($p): $n" } })
$expected += "GitHub: high/critical dependency", "GitHub: high/critical code", "GitHub: open secret", "GitHub: last security.yml", "GitHub: last portal-health.yml", "GitHub: last ci.yml", "backup repositories listed"
$expected += @(@("pageloom.co.il", "portal.pageloom.co.il") + $extraHosts | ForEach-Object { "site: $_|" })
foreach ($e in $expected) { if (-not ($lines | Where-Object { $_.Contains("|$e") })) { $lines += "FAIL|$($e.TrimEnd('|'))|no result" } }
if (-not (Test-Path $hostFile)) { $lines += "FAIL|sites.txt|missing, so client sites were not checked" }
if ((Test-Path $hostFile) -and -not $extraHosts.Count) { $lines += "FAIL|sites.txt|lists no site, so client sites were not checked" }
if ($badHosts) { $lines += "FAIL|sites.txt|$badHosts line(s) are not a plain host name" }

$fail = @($lines | Where-Object { $_ -like "FAIL|*" }).Count
$stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd HH:mm 'UTC'")
$report = @("# PageLoom security status - $stamp", "", "Checks: $($lines.Count), failing: $fail", "", "| Result | Check | Detail |", "|---|---|---|")
$report += $lines | Sort-Object | ForEach-Object { "| " + ($_ -replace "\|", " | ") + " |" }
$file = Join-Path $OutDir ("SECURITY-STATUS-" + (Get-Date).ToString("yyyy-MM-dd") + ".md")
$report | Out-File $file -Encoding utf8
$report
"report: $file"
exit $(if ($fail -or !$lines.Count) { 1 } else { 0 })
