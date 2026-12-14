# Israeli requirements: desk review and unresolved risks (2026-12-14)

**Not legal advice and not legal clearance.** The owner decided on 2026-12-14 not to pursue external legal review at this stage. This document lists what was checked, how reliable each source was, and which risks remain open, so the decision is made with the facts in view. Nothing here has been confirmed by a lawyer.

## Verified from official government pages (read 2026-12-14 in the built-in browser)

| Topic | Official source | What it states (summary, not legal advice) |
|---|---|---|
| Duty to inform | [Privacy Protection Authority: duty to inform](https://www.gov.il/he/pages/duty_to_notify) (updated 13.08.2025) | Section 11 of the Privacy Protection Law: a request to a person for personal information to be held in a database must state the purpose, to whom it will be passed and why, whether supplying it is a legal duty or voluntary and the result of declining, the controller's name and contact, and the rights to view (section 13) and correct (section 14). It applies whether or not the person consents. Notice should be in clear, simple language, given together with the request. Collecting without sufficient notice affects the validity of informed consent and may breach the law. Detail scales with sensitivity and context. A processor that wants to reuse data for another purpose must inform and get consent. |
| Amendment 13 | [Privacy Protection Authority professional guide](https://www.gov.il/he/pages/guide_tikon13_professional) (published 14.08.2025, updated 21.08.2025) | In force from 14 August 2025. The page summary lists: updated core definitions, narrower database registration, a duty to notify about large databases holding specially sensitive information, a duty to appoint a privacy protection officer (DPO), significant financial sanctions, new criminal offences, and removal of the shortened limitation period. **The detailed thresholds are in the attached PDF, which was not read**, and the Authority also lists a non-enforcement policy for the DPO duty that was not read. |
| Website accessibility | [Commission for Equal Rights of Persons with Disabilities: website accessibility guide](https://www.gov.il/he/pages/website_accessibility) (updated 16.03.2026) | Internet services to the public must be accessible under the Service Accessibility Adjustments Regulations 5773-2013. The owner, holder or operator of the service is responsible; site builders are not obliged in themselves but act on the instructions of the service owner, and a builder who is also the service provider is obliged. Covers for-profit bodies (company, licensed dealer), public bodies and non-profits. Exemptions: a **full exemption** for an exempt dealer or turnover below 120,000 NIS; a temporary 3-year exemption for an existing site (first operated before 26 Oct 2017) with turnover between 120,000 and 1,000,000 NIS, conditional on publishing accessible contact routes; new sites above 120,000 NIS must be accessible unless the Commission grants an exemption; technological-infeasibility exemptions per adjustment. An owner must be able to show their exemption and its data if sued or supervised. **The sub-pages on the technical standard level and the accessibility statement were not read.** |

| Registration and notification (Amendment 13) | [Authority Q&A on database registration and the notification duty](https://www.gov.il/he/pages/rishom_tikon13) (updated 17.08.2025) | Only the list of questions was readable; the answers are collapsed. The questions show that registration under section 8A(a) concerns a public body, or a body whose main purpose is collecting personal data to pass on for a fee or as a business (including direct mail), holding specially sensitive data on more than 100,000 people; other cases fall under a notification duty in section 8A(b); a database registered before the amendment may no longer need registration. Whether either applies to PageLoom was not determined. |
| DPO enforcement | [Temporary non-enforcement policy for appointing a DPO](https://www.gov.il/he/pages/enforcement25) (published 11.08.2025) | The duty to appoint a privacy protection officer applies to public bodies and many private bodies "under the conditions in the law" (conditions not stated on that page). The Authority said it would not enforce the appointment duty until 31.10.2025; that date has passed. Whether the duty reaches PageLoom is not determined. |
| Accessibility scope details | [Same accessibility guide, chapters on which services are covered](https://www.gov.il/he/pages/website_accessibility) | Covers text, documents, images and video on websites and apps. Third-party content the owner did not create or commission is not the owner's duty. Documents created after 25 Oct 2017 must be accessible, and online forms used to receive a service must be. Video accessibility (captions) applies only to public authorities or bodies with average turnover above 5 million NIS. Apps for phones and tablets are covered. The page says content must meet "the internet standard" but the level and the accessibility-statement rules were not found in the chapters read. |

**Correction:** earlier in this review a third-party figure of 100,000 NIS was mentioned as the exemption threshold. The official page says 120,000 NIS (and an exempt dealer). The earlier figure is withdrawn.

## Still only from secondary sources or not read

- Electronic Signature Law 5761-2001: the government page was not located; summaries only (three tiers; a simple electronic signature is electronic information associated with a message). Not verified.
- The technical level required for websites (secondary sources say WCAG 2.0 AA via IS 5568) and the accessibility statement duty: not stated in the official chapters read; the guide's timeline chapter and the Standards Institution text were not read.
- The Amendment 13 PDF (DPO conditions, sanction amounts, full thresholds) and the collapsed answers on the registration Q&A: not read (the PDF is linked from the guide page).
- Marketing messages, consumer protection, other statutes: not researched.

## What the product already does (verified in code)

- Approval statement is short, shown in full, needs one explicit tick and one button; approval of the website and authorization to publish are separate records.
- Each record keeps who (user id, name, email at that moment), when, which website version, the exact statement text and version, per-round history and a digest that detects later edits.
- Review links can never approve; only owner-designated client users can; nothing is approved by silence.
- Public form: required, not pre-ticked consent; consent wording version stored per enquiry; minimum fields; IP kept only as a shortened hash.
- Retention controls for attachments exist (manual run); sign-in tokens stay in memory only.

## Unresolved risks (open; owner has chosen to proceed without legal review)

| # | Risk | Why it is open | Mitigation today |
|---|---|---|---|
| 1 | Privacy law: the duty to inform is now read from the official page (see above); which role PageLoom has (controller, processor or both), whether registration, notification or a DPO applies to it | Detailed guide PDF not read; no lawyer | Minimal data; internal drafts in `docs/legal-drafts/`; periods and roles undecided |
| 2 | No published privacy notice or form disclosure; the live form's tick alone does not state controller, recipients or rights | Draft 08 matches the section 11 list but is unpublished | Draft 08; consent version label stored |
| 3 | Strength of an in-product approval as evidence (simple electronic consent, not a signature) | Official text not read | Identity, time, version, exact text and digest recorded; a signed agreement would add support |
| 4 | No signed customer agreement in the repository; terms are shown in the product at the start of the engagement | Contract not drafted by counsel | Terms card in the client section; internal agreement draft |
| 5 | Accessibility: official page confirms a duty on the service owner (with turnover-based exemptions) but the technical standard level and the statement duty were not read; no audit of delivered sites; the Portal approval screens got a local review on 2026-12-14 (labels, descriptions, focus, targets) | No external audit | Keyboard, labels and contrast are checked informally in QA |
| 6 | Cross-border processing and sub-processors (cloud provider, site builder, code host) | Disclosure and terms not reviewed | Sub-processor list in internal drafts; European cloud region |
| 7 | Retention and deletion on request: tools now exist (enquiry delete, subject export, manual retention run, client account erase) but are not deployed (only the approval v2 and publish screens are live, see OWNER-QUEUE A1) and periods are undecided | See `docs/RETENTION-AND-DELETION-PLAN.md` | Attachment purge exists; manual run |
| 8 | Marketing-message and consumer-protection rules (not researched) | Out of scope of this desk review | PageLoom does not send marketing from form data |

## Suggested next steps that need no lawyer

Read the Amendment 13 guide PDF and the Authority's Q&A on registration and DPO; read the accessibility sub-pages on the standard and the statement; locate the official Electronic Signature Law text; decide retention periods (plan in `docs/RETENTION-AND-DELETION-PLAN.md`); approve and publish draft 08 once the controller details are filled in.
