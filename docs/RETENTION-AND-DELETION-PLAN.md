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
