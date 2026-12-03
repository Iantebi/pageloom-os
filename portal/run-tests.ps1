param([string]$Filter = '')
# Runs the portal test suite against local Auth + Firestore emulators (demo project, dummy data only).
# Needs JDK 21 (default Java 17 is too old for the current emulator) and must run in a normal terminal.
$jdk = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot'
if (Test-Path $jdk) { $env:JAVA_HOME = $jdk; $env:PATH = "$jdk\bin;$env:PATH" }
Set-Location $PSScriptRoot
node scripts/build-client.mjs
node node_modules/firebase-tools/lib/bin/firebase.js emulators:exec --only auth,firestore,storage --project demo-pageloom-portal "node node_modules/vitest/vitest.mjs run $Filter" *> test-run.log
Get-Content test-run.log -Tail 80
