# Retention and deletion: current state and implementation plan (2026-12-14)

A plan only. Nothing here deletes data, enables a schedule, or touches production. Each build step is a normal repo change with tests on emulators and dummy data; running anything against real data needs a fresh, specific approval (root `CLAUDE.md`).

## Current state (verified in code)

| Data | Where | Kept for | Delete control today |
|---|---|---|---|
| Feedback attachment files | Portal storage | 12 months after final approval; 90 days after last activity if never approved (decided 2026-12-13) | Built (`feedback-retention.ts`): dry-run by default, per-site purge on request, audit-logged; **not scheduled**, owner-run |
| Feedback request text, locators, hashes, timestamps | Firestore | No end date | None (by design: the approval digest and record depend on them) |
| Approval and publish-authorization records | Firestore | No end date | None (evidence) |
| Public enquiries (name, contact, message, consent version, shortened IP hash) | Firestore, per tenant | No end date | **None**: no per-enquiry delete, no "handled" flag, no age-based purge |
| Audit log | Firestore | No end date | None |
| Portal user accounts (name, email) | Auth | While the user exists | No account disable or erase flow found in the Portal code |
| Daily Firestore exports and tenant backups | Backup bucket | Not verified in this review (check the bucket's lifecycle setting) | Unknown; assume deleted data persists in backups |
| Base44 app records (leads, discovery, onboarding) | Base44 | Not controlled by this repo | Platform-side only |

## Gaps that matter (in order)

1. **Enquiries cannot be deleted or aged out.** A visitor who asks for deletion cannot be served from the product; the notice draft promises that right.
2. **Retention periods for enquiries, approval records and the audit log are undecided** (owner decision).
3. **Attachment retention is not scheduled** (owner-run only; scheduling needs an approval).
4. **No disable or erase flow for a departed client user** (account plus references in records).
5. **Backups keep deleted data until they expire**; deletion promises must say so.
6. **Base44-side records are outside this repo's control.**

## Proposed operational defaults (owner proposal 2026-12-14; NOT active, NOT authorization to delete or to publish any notice)

| Data | Proposed default | Basis |
|---|---|---|
| Enquiries | 12 months after the last handling activity (status change, reply logged); the manual tool now counts from the last handling timestamp (`handledAt`, set when an enquiry is marked handled), else from creation | Owner proposal; purpose limitation (the form promises use only to reply) |
| Approval and publish-authorization records | 7 years, subject to applicable legal requirements and documented business necessity | Owner proposal; evidence of the client's approval. A legal minimum was not verified |
| Feedback attachments | Existing policy: 12 months after approval, 90 days if never approved | Decided 2026-12-13 |
| Application audit log (who did what, ids only) | Recommend 24 months | Recommendation. Regulation 10(d) of the 2017 data-security regulations requires access logs for databases at medium or high security level (official guide: https://www.gov.il/BlobFolder/reports/takana10d/ar/takanat10d.pdf, found by search, not read in full); a specific period was **not** found in the sources read |
| Cloud platform logs (Cloud Run, Hosting, Auth) | Platform default (documented default for the standard log bucket is 30 days; not verified for this project) | Recommendation: leave as is unless counsel or the guide requires longer |
| CI logs (GitHub) | Platform default (documented 90 days) | No personal data expected |
| Daily exports and backups | Per bucket lifecycle (to verify before launch) | Deleted data persists in backups until they expire; the notice must say so |

**Legal requirement versus recommendation:** the only verified legal point here is that information at collection must state purpose, recipients, whether giving it is voluntary, the controller and the access and correction rights (official duty-to-inform page). All periods above are business recommendations; no statutory period for enquiries or approval evidence was found in the sources read.

## D1 and D2: recommendation and uncertainties (2026-12-14)

**D1 enquiries: recommend 12 months after the last handling activity.** For: the form promises use only to reply; shorter holding limits exposure; the Authority's amendment removed the shortened limitation period for privacy claims (official guide page), so old personal data carries lasting risk. Against: deleting an enquiry also deletes its consent evidence, so a later dispute about that person cannot be answered; 12 months may be shorter than the client wants for repeat customers. Uncertain: no statutory period for enquiries was found; whether the client or PageLoom is responsible for deletion depends on the controller question below. Do not activate: the tool is owner-run, dry run first.

**D2 approval and publish-authorization records: recommend 7 years.** For: these are the evidence that the client approved and authorized publication; a seven-year horizon is commonly used for civil claims and business records. Against: they hold the approver's name and email, so keeping them longer than needed is itself a privacy cost. Uncertain: the general limitation period and any legal minimum were **not verified from an official source**; the recommendation rests on business necessity only. Option to reduce risk later: keep the signed record but redact contact details after a shorter period (needs a small change; not built).

## Controller and processor information still needed for the privacy notice (not invented here)
| Needed | From | Note |
|---|---|---|
| Client business: legal name, type (company, licensed dealer, exempt dealer), registration number, address, contact email for privacy requests | The client | Likely the controller of enquiry data |
| PageLoom: legal name, type, registration number, address, contact email | Owner | Likely the technical operator (processor) |
| Whether a written service or data-processing agreement exists or will be signed | Owner | Draft 07 is internal only |
| Hosting providers to list | Verified below: Google Cloud (Firebase, Cloud Run, Firestore, Storage, Auth) in `europe-west1`; the site builder (its host serves the public site); GitHub (private source backups, no personal data by design); the DNS provider; an email-forwarding service for business mail | Confirm each against the real accounts before publishing |
| Contact route and response time for access and correction requests | Owner | Draft 08 has a placeholder |

## Verified processing facts (for the notice)
- **Where data lives:** Google Cloud project `pageloom-portal-prod`, Firestore and Cloud Run in `europe-west1`, Hosting and Auth on Google (cloud plan, sections P2a and region). Backups in the separate backup project, same region.
- **Site builder and public site:** the site is hosted through the site-builder platform (its subdomain resolves to the builder's host); form submissions go to the Portal API, not to the builder.
- **Source backups:** GitHub private repositories (code and public media only, no personal data by design).
- **Email:** inbound business email is forwarded by a forwarding service (DNS record observed); Portal emails come from the Firebase Auth sender.
- **Roles (not a legal conclusion):** the client business decides why enquiries are collected (likely controller); PageLoom operates the systems (likely processor). A short service agreement should state this; unresolved.
- **Gaps to close before the first real enquiry:** verify the backup bucket lifecycle; fill in controller details in draft 08.

## Status of the plan (updated 2026-12-14)

| Step | State |
|---|---|
| R1 periods | **Open: owner decision.** The retention tool has no default period; the owner passes it explicitly |
| R2 handled flag and single delete | Built and tested (handled: any tenant member; delete: staff only, explicit confirm, audit line holds the id only) |
| R3 enquiry retention runner | Built and tested: owner only, dry run by default, explicit period, handled-only by default, per-tenant counts. Not scheduled |
| R4 subject-access export | Built and tested: staff only, tenant-scoped, matches by exact e-mail or phone digits, includes consent evidence |
| R5 schedule | Not built, needs approval |
| R6 client accounts | Built and tested: staff disable and enable (kills sessions at once), erasure request (client for self, staff for any client of the tenant), owner-confirmed erase that removes the sign-in account, membership and approver designation while keeping approval records and their digests |

## Plan (each step a separate small PR; none touches real data)

| Step | Change | Safeguards | Tests |
|---|---|---|---|
| R1 | Owner decides periods: enquiries (suggest 12 months after last contact), approval records (suggest 7 years, contractual), audit log (suggest 24 months), account erase rules | Written into the privacy notice draft only after approval | none (decision) |
| R2 | Enquiry "handled" status and staff-only delete for one enquiry (tenant admin or owner), audit-logged, hard delete of the document | `authorize()` action added to the existing table; foreign tenant = 404; confirm in UI; no bulk delete | tenant isolation, role refusals, audit line, not found twice |
| R3 | Enquiry retention runner modeled on `runRetention`: dry run is the default, an explicit flag is needed to delete, lists counts before acting, never touches records newer than the period | Same owner-run pattern; no schedule | dry-run deletes nothing; boundary dates; per-tenant isolation |
| R4 | Subject-request helper (staff): export one person's enquiries as JSON, then delete on confirmation | Identity check is a manual staff step; audit-logged | export contains only that tenant and match |
| R5 | Document the schedule as a proposal (Cloud Scheduler job, owner-run first) | Needs `APPROVE PRODUCTION ...` style approval and cost note before creation; not created here | none |
| R6 | Client user erase: disable account, redact name/email in new reads while keeping the signed approval record intact (the record is evidence and states who approved) | Decision needed on how identity in evidence is treated | redaction does not break digest |

## Do not do

No deletion of real data, no new schedule, no bucket lifecycle change, and no change to approval or publish records, until the owner approves the periods and gives a fresh approval for each production action. Attachment purges stay dry-run unless the owner asks for a real run.
