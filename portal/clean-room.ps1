# CLEAN-ROOM BUILD: proves the portal builds and passes all tests from SOURCE FILES ONLY.
# - copies the source (no node_modules, no logs, no local state) to a fresh temp folder
# - removes every BASE44* environment variable, uses no Base44 tooling or credentials
# - installs strictly from package-lock.json (npm ci), typechecks, runs the whole suite under the offline guard
$ErrorActionPreference = 'Continue'  # npm/firebase write warnings to stderr; success is judged by exit codes below
$src = $PSScriptRoot
$dst = Join-Path $env:LOCALAPPDATA 'pageloom-portal-cleanroom'
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
New-Item -ItemType Directory -Path $dst | Out-Null
robocopy $src $dst /E /XD node_modules /XF *.log /NFL /NDL /NJH /NJS /NP | Out-Null
Get-ChildItem Env: | Where-Object { $_.Name -match 'BASE44' } | ForEach-Object { Remove-Item "Env:$($_.Name)" }
$jdk = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot'
if (Test-Path $jdk) { $env:JAVA_HOME = $jdk; $env:PATH = "$jdk\bin;$env:PATH" }
Set-Location $dst
$log = Join-Path $dst 'clean-room.log'
"== files copied: $((Get-ChildItem $dst -Recurse -File | Measure-Object).Count)" | Tee-Object -FilePath $log
"== base44 env vars present: $((Get-ChildItem Env: | Where-Object { $_.Name -match 'BASE44' } | Measure-Object).Count)" | Tee-Object -FilePath $log -Append
"== npm ci" | Tee-Object -FilePath $log -Append
npm ci --no-audit --no-fund *>> $log
"npm ci exit: $LASTEXITCODE" | Tee-Object -FilePath $log -Append
if ($LASTEXITCODE -ne 0) { "npm ci FAILED - aborting"; exit 1 }
"== typecheck" | Tee-Object -FilePath $log -Append
node node_modules/typescript/bin/tsc --noEmit *>> $log
"typecheck exit: $LASTEXITCODE" | Tee-Object -FilePath $log -Append
"== build client bundle" | Tee-Object -FilePath $log -Append
node scripts/build-client.mjs *>> $log
"build exit: $LASTEXITCODE" | Tee-Object -FilePath $log -Append
"== tests (offline guard active)" | Tee-Object -FilePath $log -Append
node node_modules/firebase-tools/lib/bin/firebase.js emulators:exec --only auth,firestore,storage --project demo-pageloom-portal "node node_modules/vitest/vitest.mjs run" *>> $log
"tests exit: $LASTEXITCODE" | Tee-Object -FilePath $log -Append
Select-String -Path $log -Pattern 'Test Files|Tests  |npm ci exit|build exit|typecheck exit|tests exit|files copied|base44 env' | ForEach-Object { $_.Line }
