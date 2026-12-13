# Local demo server for a browser check: Auth + Firestore + Storage EMULATORS and DUMMY data only (src/dev-server.ts refuses non-demo projects).
# Needs JDK 21 and must run in a normal terminal. Stays running until Ctrl-C. Dummy users: clienta|clientb|clientc|admin|owner @example.test / Dummy-pass-123!
$jdk = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot'
if (Test-Path $jdk) { $env:JAVA_HOME = $jdk; $env:PATH = "$jdk\bin;$env:PATH" }
Set-Location $PSScriptRoot
node scripts/build-client.mjs
node node_modules/firebase-tools/lib/bin/firebase.js emulators:exec --only auth,firestore,storage --project demo-pageloom-portal "node node_modules/tsx/dist/cli.mjs src/dev-server.ts"
