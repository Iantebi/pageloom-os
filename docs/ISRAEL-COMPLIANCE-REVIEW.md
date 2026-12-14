# Israeli requirements: desk review and unresolved risks (2026-12-14)

**Not legal advice and not legal clearance.** The owner decided on 2026-12-14 not to pursue external legal review at this stage. This document lists what was checked, how reliable each source was, and which risks remain open, so the decision is made with the facts in view. Nothing here has been confirmed by a lawyer.

## Sources: what was actually read

| Topic | Source | Reliability |
|---|---|---|
| Website accessibility | [W3C WAI policy page for Israel](https://www.w3.org/WAI/policies/israel) (read in full; page dated 2017) | Official-adjacent summary: the Equal Rights of Persons with Disabilities Act and the Service Accessibility Adjustments Regulations, with WCAG 2.0 Level AA required per the Commission's guidance |
| Accessibility standard text | Search results point to the Standards Institution's IS 5568 document on gov.il (September 2023 update) | **Not read**; secondary summaries say the legal baseline is WCAG 2.0 AA and part 1 was updated in 2023 |
| Privacy law, Amendment 13 | Search summaries (a Library of Congress item, law-firm and vendor notes): in force 14 August 2025; the Privacy Protection Authority published a guide the same day; duties around registration, notice and appointing a data protection officer changed | **Official pages could not be read** (the fetches of the Library of Congress item and the Authority's gov.il page returned 403). Treat every figure, including penalties, as unverified |
| Electronic signatures | Search summaries (commercial e-signature guides): Electronic Signature Law 5761-2001 recognizes simple, secure and certified signatures; a simple one is any electronic information associated with a message | **Official text not read**; summaries disagree in places |
| Marketing messages, consumer protection, other statutes | Not researched | none |

## What the product already does (verified in code)

- Approval statement is short, shown in full, needs one explicit tick and one button; approval of the website and authorization to publish are separate records.
- Each record keeps who (user id, name, email at that moment), when, which website version, the exact statement text and version, per-round history and a digest that detects later edits.
- Review links can never approve; only owner-designated client users can; nothing is approved by silence.
- Public form: required, not pre-ticked consent; consent wording version stored per enquiry; minimum fields; IP kept only as a shortened hash.
- Retention controls for attachments exist (manual run); sign-in tokens stay in memory only.

## Unresolved risks (open; owner has chosen to proceed without legal review)

| # | Risk | Why it is open | Mitigation today |
|---|---|---|---|
| 1 | Privacy law: which duties apply to PageLoom (controller, processor or both), registration, data protection officer, notice duties after Amendment 13 | Official sources not read; no lawyer | Minimal data; internal drafts in `docs/legal-drafts/`; periods and roles undecided |
| 2 | No published privacy notice for the Portal or for client-site forms | Draft only, not in force | Form consent tick and version label; disclosure text drafted |
| 3 | Strength of an in-product approval as evidence (simple electronic consent, not a signature) | Official text not read | Identity, time, version, exact text and digest recorded; a signed agreement would add support |
| 4 | No signed customer agreement in the repository; terms are shown in the product at the start of the engagement | Contract not drafted by counsel | Terms card in the client section; internal agreement draft |
| 5 | Accessibility: conformance of the Portal and of delivered sites to the Israeli standard is not verified; no accessibility statement published; the exemption threshold sometimes cited is unverified | No audit done | Keyboard, labels and contrast are checked informally in QA |
| 6 | Cross-border processing and sub-processors (cloud provider, site builder, code host) | Disclosure and terms not reviewed | Sub-processor list in internal drafts; European cloud region |
| 7 | Retention periods and deletion on request (enquiries have no delete control; approval records and request text have no end date) | Periods not decided | Attachment purge exists; manual run |
| 8 | Marketing-message and consumer-protection rules (not researched) | Out of scope of this desk review | PageLoom does not send marketing from form data |

## Suggested next steps that need no lawyer

Read the official texts directly (Privacy Protection Authority guide on Amendment 13; Electronic Signature Law; IS 5568) and update this file; decide retention periods; run an accessibility check of the Portal client section and of the first delivered site; publish a short privacy notice once the owner approves its text.
