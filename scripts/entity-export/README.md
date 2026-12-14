# Entity-data export (encrypted, portable)

For Base44 apps that hold client records (B2, B3 first; then B5). A source backup does not contain entity records; this tool packs them into one **AES-256-GCM encrypted** archive plus a **manifest** (entity names, record counts, SHA-256 hashes; no record data). It makes no network calls and creates no credentials. Records come in as plain JSON files, one per entity, so it works with any source (a Base44 data export, or an adapter added later).

```
ENTITY_EXPORT_PASSPHRASE=<16+ chars from the password manager> node scripts/entity-export/cli.mjs pack <inputDir> <outDir>
ENTITY_EXPORT_PASSPHRASE=... node scripts/entity-export/cli.mjs verify  <archive.enc> <manifest.json>
ENTITY_EXPORT_PASSPHRASE=... node scripts/entity-export/cli.mjs restore <archive.enc> <manifest.json> <outDir>
```

Verified with dummy data only (`npm run test:backup-tooling`): round trip with matching counts, wrong passphrase, flipped byte, truncated file and altered manifest are all detected, and neither file contains readable records.

## Exact activation instructions (owner steps; nothing below was done)
1. Create a **private** storage location per app (for example a private repository or private bucket prefix); never this public repository. Store `*.enc` and `*.manifest.json` there only.
2. Put the passphrase in the password manager (one per app). Do not store it in any repository or workflow file.
3. Get the app's entity records as JSON (Base44 data export from the dashboard, or a read-only token for an adapter; the adapter does not exist yet and a token is an approval item).
4. Run `pack`, then `verify`, then a `restore` into an empty folder and compare record counts with the dashboard. Keep the manifest next to the archive.
5. Repeat after meaningful changes (weekly for B2 and B3 until a schedule is approved). A schedule needs `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=<label>)` and a decision on where the passphrase lives for automation (a GitHub secret, by name only).
