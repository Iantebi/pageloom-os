# PageLoom platform independence policy

Permanent standard for all existing and future PageLoom projects. It adds to, and never overrides, the production
deployment safety gate in the root `CLAUDE.md`. This repository is PUBLIC: nothing below that is client or business data
may be committed here.

## 1. The policy

1. **Base44 is the primary building and design platform, not an exclusive infrastructure dependency.** Use it to build and
   design; do not let it be the only place a project's code, data or logic can live.
2. **Exportable source in GitHub** wherever the platform supports export, in a PRIVATE PageLoom-owned repository for client work.
3. **Ownership and portability** of code, designs, assets and client data: standard formats (JSON, CSV, plain files), documented.
4. **Firebase for independent backend infrastructure** where a backend is needed (Firestore, Auth, Storage, Cloud Run).
5. **Reusable, platform-independent modules** (Feedback, accessibility, ...): plain web code plus a small documented integration
   surface (for example one script tag and a registered origin). No module may require a Base44 SDK to function.
6. **Backups, migration documentation and recovery procedures** for every project; a restore is rehearsed, not assumed.
7. **Identify proprietary dependencies, export limitations and lock-in risks** and record them in the register below.
8. **Verify independence where feasible**: an exported project must be shown to build and run without the original platform.
9. **No unnecessary infrastructure, cost or complexity**, and **no deploy or production change without explicit approval**
   (the root `CLAUDE.md` gate applies).

## 2. What a project must have before it counts as independent

| Item | Evidence |
|---|---|
| Source in a private PageLoom-owned GitHub repo | repo URL recorded in the project's migration note |
| Data export in a documented standard format | export command or file layout, record counts |
| Secrets listed by NAME only (never values) | list in the migration note; values live in a secret store or password manager |
| Platform-only dependencies documented | entry in the register below |
| Restore or rebuild rehearsed | date and result recorded |
| Domain, DNS and SSL ownership recorded | who controls them and how to repoint |

## 3. Dependency and lock-in register

Add a row whenever a project starts using a proprietary feature. "Portable?" means: can it be moved without losing function or data.

| Dependency | Used for | Portable? | Export limitation / mitigation |
|---|---|---|---|
| Base44 builder and generated frontend code | Building and designing sites and apps | Mostly: source is exportable | Keep the exported source in GitHub; rebuild to a standard static or Node host to prove it |
| Base44 entities and records | App data | Data yes, metadata no | Export to JSON/CSV on a schedule; record metadata (timestamps, ids) is not fully exportable |
| Base44 secrets and connector tokens | Third-party access | **No** | Secret values and OAuth tokens cannot be exported: keep names only, re-authorize on a new host |
| Base44 auth and users | Sign-in | **Partly** | Password hashes and social-login links are not exportable: users must reset or re-link |
| Base44 backend functions | Server logic | Code yes, runtime bindings no | Keep business logic in small pure modules, separate from the platform SDK |
| Base44 hosting, custom domain, SSL | Serving the site | **No** | Domain ownership stays with PageLoom; document the DNS change needed to move |
| Base44 built-in file storage | Uploaded files | Files yes, URLs no | File URLs change on move; prefer Firebase Storage for client files |
| Base44 analytics, session recordings, builder chat history | Insight, history | **No** | Not exportable; do not rely on them as a record |
| Firebase / Google Cloud (Firestore, Auth, Storage, Cloud Run, Hosting) | Independent backend | Yes with effort | Data exports exist (the Portal has its own tenant export and restore); Admin SDK calls are not abstracted, so a move is a port, not a flip |
| Feedback module | Visual review and approval | **Yes** | See section 4 |

## 4. Feedback module assessment (verified 2026-12-13)

- **Client side is plain JavaScript.** The loader and overlay (`portal/public/feedback/loader.js`, `overlay.js`) use no framework and no Base44 SDK. A host site needs one script tag and its origin registered; it works on any site, Base44 or not.
- **Server side runs without Base44.** The Portal is Express on Node with the Firebase Admin SDK. The whole Feedback workflow (review, attachments, rounds, approval, retention, approvers) was run and tested locally against the Firebase emulators with no Base44 involved.
- **Data is portable.** The approval record exports as JSON (`pageloom-feedback-record/1`) with recomputed hashes; attachments are re-encoded WebP files referenced by id; each tenant can be exported and restored by the Portal's own backup code.
- **Lock-in that remains:** Firebase services (Firestore, Auth, Storage) are used directly through the Admin SDK, and identity is Firebase Auth. File storage already sits behind an `ObjectStore` interface; the database does not. Moving off Firebase would be a port of the data layer, not a configuration change.
- **Not verified:** a restore of the Feedback data into a fresh non-emulator project, and deployment on a non-Google host. Neither has been done; both would need approval because they involve cloud resources.

## 5. How this is checked

At the end of each project phase, in the report: which register rows changed, whether the independence evidence in section 2 is complete, and
anything that is proprietary and new. Keep this document and the root `CLAUDE.md` section in step.

## 6. Coverage and gaps (reconciled 2026-12-13)

| Area | State | Gap / next step |
|---|---|---|
| Base44 source export | Eight apps have a private snapshot repo in the PageLoom GitHub organization (2026-12-10) | Only one app has a working daily schedule; one is disabled; six have none. Owner decides which apps need daily backups (needs a read-only token each) |
| Base44 data (entities) export | Handled app by app (for example the lead-form Sheets backup) | No uniform scheduled entity export yet; needs a design per app and approval for any token or schedule |
| Firebase / Firestore backups | Daily export bucket, watchdog and a real restore drill (2026-12-10) | Off-project vault is prepared in code, not applied (needs approval) |
| Backup verification | Hash manifest, freshness check, kit `verify.sh` | Freshness alerts reach the owner only through GitHub failure email; no independent dead-man's-switch configured |
| Feedback module | Plain JavaScript client, Node backend, JSON export | See section 4; restore into a fresh project not rehearsed |
| Accessibility module | **Does not exist as a reusable module.** Only general accessibility notes in the launch docs | Specify before building: same shape as Feedback (one script tag, registered origin, no Base44 SDK). Not started; needs a plan and approval |

## 7. New client onboarding checklist (standard)

1. Create the app in Base44; record its name only in the private inventory, never in this repo.
2. Private backup repo and daily backup: `scripts/backup-onboard/onboard.sh`, then the owner sets the read-only token in their own
   terminal, then `verify.sh`. The app is not done until verify passes and the freshness check is green.
3. Domain and DNS owned by PageLoom; record how to repoint.
4. Feedback: register the client origin, add the loader tag, designate at most two approvers (owner action), confirm retention terms.
5. Data: list entities and files that hold client data; define export format and where the export lives (private store only).
6. Record every Base44-only dependency in the register above.
7. Restore note: how to rebuild from the backup repo (copy `daily/`, `npm ci`, `npm run build`, re-create secrets and connectors).
8. Add the project to `docs/MASTER-STATUS.md` and, after each publish, refresh the backup.

## 8. Verified capabilities versus assumptions (2026-12-14)

| Claim | Status | Basis |
|---|---|---|
| Base44 source of each app is held in a private PageLoom GitHub repo | **Verified** | Read-only listing: eight private repos in the organization |
| Source can be restored and built outside Base44 | **Verified** for the rehearsed snapshots (copy, install, build) | Backup kit `verify.sh`; runbook 2026-12-10 |
| One app has a working daily backup with a green freshness check | **Verified** | Run and freshness check succeeded 2026-12-13 |
| The other seven apps are backed up daily | **Not true**: one-time snapshots only | BACKUP-COVERAGE-PLAN |
| Entity data (records) is exported on a schedule | **Not verified / not in place** for the apps holding client records | BACKUP-COVERAGE-PLAN |
| Feedback and the Portal run without Base44 | **Verified** locally on emulators and live with dummy data in the production Portal project (the build before 2026-12-14; revision 00003 now serves newer code) | Tests; INDEPENDENCE-PROOF.md; PRODUCTION-CLOUD-PLAN section 21 |
| The Feedback module works on a real Base44 page with its real security settings | **Assumed**: only a dummy page was checked | Integration standard, limits |
| Firestore data can be restored | **Verified** (drill 2026-12-10, plus tenant backup/restore live E4 9/9) | Runbook; PRODUCTION-CLOUD-PLAN |
| Users, passwords and connector tokens move with an exported app | **No**: not exportable | Register (section 3) |
| Hosting, custom domain and SSL move with the source | **No**: re-created on the new host; DNS is owned by PageLoom | Register |
| Moving the backend off Firebase is a configuration change | **No**: a port of the data layer | Section 4 |
| The cost of running independently is as estimated | **Assumed**: estimates, no invoice yet | ACTIVATION-PLAN section 4 |
