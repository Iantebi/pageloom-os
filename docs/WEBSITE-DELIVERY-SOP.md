# PageLoom website delivery SOP

Reusable for every client site. Eight stages, each with an owner, an exit gate and the evidence to keep. The detailed per-step guides already exist in [`docs/client-playbook/`](client-playbook/README.md); this file is the single spine that ties them to Feedback, backups and approvals. Generic: no client names or ids (the repo is public).

**Discovery → Build → Demo → Feedback → Final Approval → Deployment → Handover → Maintenance**

| # | Stage | What happens | Exit gate (all must be true) | Evidence | Playbook |
|---|---|---|---|---|---|
| 1 | **Discovery** | Deal closed by the owner, client record created, questionnaire sent and completed, assets collected | Owner closed the deal; questionnaire complete; image rights confirmed; consent wording agreed | CRM record, completed questionnaire (private store only) | 01-04 |
| 2 | **Build** | Base44 app built from the brief; source exported to a private PageLoom GitHub repo; backup onboarded | Build complete in Base44; private backup repo exists and `verify.sh` passes; secrets listed by name only; migration note started (Base44-only dependencies) | Backup repo, verify output, register row | 05-08 |
| 3 | **Demo** | Internal QA, then a preview the client can see (no real data sent anywhere) | Internal QA checklist passed (mobile, RTL/LTR, forms, accessibility basics, no real messages); preview link works | QA notes | 08, 09 |
| 4 | **Feedback** | Review through the Feedback module: loader tag in a draft checkpoint, origin registered, round 1 opened, client reviews and submits, team resolves, round 2 if needed | Integration checklist in [FEEDBACK-INTEGRATION-STANDARD.md](client-portal/FEEDBACK-INTEGRATION-STANDARD.md) complete; every request in each round is done or out of scope; at most two rounds | Round records (exportable JSON) | 10, 11 |
| 5 | **Final Approval** | The designated approver gives the final approval in the Portal | Approver designated by the owner; approval recorded; JSON record exported and stored privately | Approval record with hashes | 12 |
| 6 | **Deployment** | Domain, SSL, publish. **A production change: needs the owner's fresh, specific approval** (root `CLAUDE.md`) | Backup refreshed right before publish; domain and DNS ownership recorded; the loader tag removed or left inert as agreed; approval phrase received for this action | Approval message, publish checkpoint id | 13 |
| 7 | **Handover** | Site live, client told how to get support, records filed | Backup running and freshness green; migration note, restore note and register updated; support route given; attachment retention explained (12 months after approval); this project added to `docs/MASTER-STATUS.md` | Handover note (private), registry row | 14, 15 |
| 8 | **Maintenance** | Support, small fixes after launch, refreshing the backup after every publish, dependency and certificate checks | Backup freshness green; domain and SSL valid; changes after launch follow the same approve-before-publish rule; any new proprietary dependency added to the register | Freshness results, register changes | 15 |

## Quality gates (checked in the stage shown; reuse the existing documents, do not duplicate them)

| Area | Requirement | Where checked | Reference |
|---|---|---|---|
| Responsive design | Mobile (about 375 px), tablet, desktop; no horizontal scroll; touch targets at least 44 px | Demo (3) and before publish (6) | `client-playbook/08-internal-qa.md` |
| Hebrew and English | RTL pages dir=rtl, LTR pages dir=ltr; no mixed-direction breakage in forms | Demo (3) | same |
| Accessibility | Keyboard use, visible focus, labels, contrast, alt text; the accessibility statement text needs counsel (open). There is no reusable accessibility module yet | Demo (3) | `PLATFORM-INDEPENDENCE.md` section 6 |
| Privacy | Forms carry the approved disclosure and a consent tick (not pre-ticked); data collected is the minimum; the privacy notice is linked once approved | Build (2), before publish (6) | `legal-drafts/` (drafts, not in force) |
| Security | Origin registered exactly; no secrets in client code; Portal checks per `ACTIVATION-PLAN.md` section 3 | Feedback (4), Deployment (6) | `ACTIVATION-PLAN.md` |
| Feedback | Integration checklist complete | Feedback (4) | `client-portal/FEEDBACK-INTEGRATION-STANDARD.md` |
| Backups | Private repo, verified backup before any change and after each publish; data export for apps holding records | Build (2), Deployment (6), Maintenance (8) | `BACKUP-COVERAGE-PLAN.md`, `BACKUP-OPERATIONS.md` |
| Domain and SSL | DNS owned by PageLoom, records documented, HTTPS valid, no change to unrelated records | Deployment (6) | `client-portal/PRODUCTION-CLOUD-PLAN.md` (P8) |
| Rollback | Previous Base44 checkpoint noted; Portal previous revision noted; loader tag removable | Deployment (6) | `ACTIVATION-PLAN.md` section 6 |

## Rules that apply at every stage

- Nothing real is sent to a client or a client's customers during demo or dry runs.
- Client data, tokens and app ids stay in private systems; this repo holds only generic procedure.
- Anything that changes a live site, DNS, cloud configuration, schedules, credentials or cost needs a fresh, specific approval in the current message.
- Platform independence ([PLATFORM-INDEPENDENCE.md](PLATFORM-INDEPENDENCE.md)): source in a private repo, standard-format data export, Base44-only dependencies recorded, restore rehearsed.
- Two revision rounds are the agreed scope; further changes are a new engagement.

## Roles

Owner (PageLoom): closes deals, approves every production action, designates the client's approver. Staff (admin): runs reviews, resolves requests. Client: reviews in rounds; only the designated approver approves. Claude sessions: prepare and test; never deploy, publish or contact clients without the owner's approval.
