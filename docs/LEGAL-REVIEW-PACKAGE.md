# Legal review package: Feedback approval, agreement, privacy and retention

> **Superseded 2026-12-14:** the owner decided not to pursue external legal review now, and the approval statement is now version 2 with a separate publish authorization (see `docs/ISRAEL-COMPLIANCE-REVIEW.md`). This package describes version 1 and is kept for reference and for any later review.

Prepared 2026-12-14 for the owner and counsel. **This is a fact pack and a list of questions. It is not legal advice, it states no legal conclusion, and nothing in it is legal clearance.** The approved wording in [ACTIVATION-PLAN.md](ACTIVATION-PLAN.md) section 5 is unchanged; proposed changes are in section 6 and are not applied. Facts below were checked in the code and docs on this date.

Labels: **[REQ]** a requirement the repo's own launch documents already set (not a statement of law); **[IMPL]** an implementation choice PageLoom made and may change; **[Q]** a question only professional legal review can answer.

## 1. The wording under review (statement version 1, shown in the Portal and written into the record)

- Hebrew and English text: see ACTIVATION-PLAN section 5 (identical to `APPROVAL_STATEMENT` in `portal/src/feedback.ts`).

## 2. What the product actually does (verified)

| Topic | Fact |
|---|---|
| Rounds | At most two revision rounds per site; the limit is enforced in a database transaction, not only in the interface. |
| Lock | Submitting a round locks it; the client cannot edit it afterwards. |
| Resolution | Staff set each request to done or out of scope (out of scope requires a written note), or leave it open or "needs clarification". A round can complete only when every request is done or out of scope. |
| Approval gate | Approval is possible only after the latest opened round is completed, once, and cannot be changed (create-only record). |
| Who can approve | Only a client user the owner designated for that tenant (at most two). Nobody designated means nobody can approve. Staff and review links can never approve. |
| What is recorded | Approver user id, **name and email as of that moment**, role, timestamp, statement version, per-round request hashes and one overall SHA-256 digest; plus an audit entry. |
| What is not recorded | IP address, device or browser, a signature image, any identity check beyond the Portal login (email and password, optional second factor for staff). |
| Export | Staff can export a JSON record with hashes recomputed to show nothing changed afterwards. |
| Attachments | Images only. Deleted 12 months after approval, or 90 days after last activity if never approved, or on staff request; text, locators, hashes, timestamps and the approval record are kept. |
| Notifications | Staff-only log lines (alerts prepared, not applied). Nothing is emailed to the client by the module. |

## 3. Comparison with the agreement and other documents

- **No customer agreement exists in the repository** (no agreement, terms, privacy notice or data-processing text was found, and none was accessible). The only matching file in the working folder is unrelated to PageLoom and was not opened.
- [REQ] `docs/company/LAUNCH-READINESS.md` lists, as a launch blocker, counsel and owner approval of: agreement, privacy, accessibility, terms/DPA and electronic-signature consent. `docs/FIRST-CUSTOMER-RUNBOOK.md` and `docs/LAUNCH-BOARD.md` repeat it. Status: **not done** as far as any repo document shows.
- [IMPL] `docs/company/BUSINESS-RULES.md` sets "two included revision rounds" as a default that does **not** override a signed agreement. The Feedback module hard-codes two rounds, so the module and the agreement must say the same thing.
- **Mismatch found:** the older client playbook, step 12, has the customer tick three things: reviewed, approve, and **authorize PageLoom to connect the domain and publish**. The Feedback statement covers the first two but contains **no publish or domain authorization**. [Q] Is a separate authorization needed, and where is it recorded? ([IMPL] today publication needs the owner's approval inside PageLoom; the client's authorization is not captured by the Feedback record.)
- **Wording versus workflow:**
  - "all my requests ... were handled or settled" is true of requests marked done **and** of requests marked out of scope. A client could approve while some of their requests were declined as out of scope. [Q] Is "settled" clear enough, or must declined items be acknowledged?
  - "under the agreement" assumes an agreement with that wording exists. [Q] Which agreement, and is it signed before approval?
  - The statement says no further rounds will be opened after approval; the product enforces this (one approval, no reopen).

## 4. Issues for counsel, by topic

### 4.1 Approver authority
- [IMPL] Authority comes from the owner designating up to two Portal users per tenant. There is no written authority from the client company in the system.
- [Q] Is a designation by PageLoom's owner enough to show the person may bind the client? Should the client confirm the approver in writing first, and should the statement name the person and the company?
- [Q] Staff accounts can never approve; is that sufficient separation?

### 4.2 Approval evidence
- [IMPL] Evidence is a database record plus hashes, name and email as of the moment, and the Portal login. No IP or device data is kept.
- [Q] Is this adequate as evidence of consent? Is a qualified or advanced electronic signature expected for this kind of approval? (The product treats it as documented consent only, not a signature.)
- [Q] How long must approval records be kept, and in what form (current: kept with the tenant until deleted by PageLoom; export is manual).

### 4.3 Agreement terms (to be written; not in the repo)
Scope and price; the two included rounds and what counts as a round or a new engagement; effect of approval and of silence (the product never treats silence as approval); ownership of content, code and files; portability and handover of source; hosting and domain ownership; third-party platforms (site builder, cloud hosting); liability and warranty; termination and data return.

### 4.4 Privacy
- Personal data the Portal handles: staff and client names and emails (accounts and approval record); free text and images the client writes or attaches in reviews (may contain personal data); public-form enquiries (below).
- [REQ] A privacy notice for the Portal and one for public forms are launch items and are missing.
- [Q] Applicability and obligations under Israeli privacy law and any other law that applies to PageLoom and its clients (for example registration, security and notice duties), and PageLoom's role (controller, processor or both) for client site visitors' data.
- [Q] Cross-border processing: data is processed in a European cloud region by a US-based provider and a US-based site builder. What disclosures or terms are needed?
- [Q] Data-processing terms with each client ([REQ] already listed as "DPA").

### 4.5 Retention
- [IMPL] Attachments: 12 months after approval; 90 days after last activity if never approved; on request. Text, locators, hashes, timestamps and the approval record are kept without an end date. Enquiries: kept until deleted; no automatic deletion and no mark-as-handled or delete in the panel yet. The retention run is manual (owner), not scheduled.
- [Q] Are these periods acceptable, is an end date needed for the approval record and for enquiries, and how are deletion requests handled?

### 4.6 Public lead forms
- Fields collected: name; email or phone (one is required); optional message and event details. The visitor must tick a required, not pre-ticked box before sending.
- Current Hebrew consent text (client site template): "אני מאשרת שהפרטים שאמלא יישמרו לצורך מענה לפנייה בלבד." The server stores only that consent was true; it does not store the wording or its version, and there is no link to a privacy notice on the form.
- [IMPL] Abuse limits (rate limits, hidden-field trap, size caps) exist; stored fields are plain text; no new-enquiry email is sent.
- [Q] Does the form need a privacy-notice link, the controller's identity, purposes, retention and the right to ask for deletion? Should the consent wording and version be stored with each enquiry? Is marketing use excluded by the "for answering the enquiry only" wording?

## 5. Documents that are missing (to be drafted by counsel or approved by them)

1. Customer agreement for site projects (including revision rounds and effect of approval).
2. Portal terms of use for client users.
3. Privacy notice for Portal users.
4. Privacy notice and consent wording for public forms on client sites.
5. Data-processing terms with each client.
6. Accessibility statement or commitment (listed as a launch item).
7. Retention and deletion terms (attachments, approval records, enquiries, backups).
8. Electronic-consent terms (what an in-Portal approval means).
9. A record of sub-processors and where data is processed.
10. Incident-notification procedure approved by counsel (the support playbook says to follow it; no approved version is in the repo).

## 6. Proposed wording changes (DRAFTS for counsel; **not adopted, not in the product**)

Adopting any of these means a new statement version (version 2), a code change and a decision by the owner. Records approved under version 1 keep version 1.

| # | Change | Why (from section 3) |
|---|---|---|
| A | Name the approver and the client, and say they are authorized | Approver authority |
| B | Say that requests marked out of scope were seen | "Settled" ambiguity |
| C | Refer to the specific agreement | "Under the agreement" |
| D | Add (or deliberately keep separate) the publish and domain authorization | Playbook mismatch |
| E | Tell the approver what is recorded | Evidence and privacy transparency |

Draft version 2, Hebrew (for counsel; bracketed fields are filled automatically or by the client):
> אני, [שם המאשר/ת], מורשה/ית מטעם [שם הלקוח] לאשר את האתר. אני מאשר/ת שעברתי על האתר, שכל הבקשות שהגשתי בסבבי התיקונים שנפתחו (עד שני סבבים) טופלו או הוכרעו, לרבות בקשות שסומנו כמחוץ להיקף, ושהאתר מאושר בגרסתו הנוכחית. לאחר האישור לא ייפתחו סבבי תיקונים נוספים במסגרת [שם ההסכם / תאריכו]. [אני מאשר/ת ל-PageLoom לחבר את הדומיין ולפרסם את האתר.] שמי, כתובת הדוא״ל שלי, מועד האישור וגרסת הנוסח יישמרו כראיה לאישור זה.

Draft version 2, English:
> I, [approver name], am authorized on behalf of [client name] to approve the website. I confirm that I have reviewed the website, that the requests I made in the revision rounds that were opened (up to two) were handled or settled, including requests marked as out of scope, and that the website is approved in its current version. After approval no further revision rounds will be opened under [agreement name / date]. [I authorize PageLoom to connect the domain and publish the website.] My name, email address, the time of approval and the version of this wording will be kept as evidence of this approval.

Bracketed parts are options for counsel to keep or drop.

## 7. Evidence counsel can be given

The exported JSON record of a dummy-data site (statement version, per-round hashes, digest, timestamps), the test files `feedback.test.ts`, `feedback-approvers.test.ts`, `feedback-retention.test.ts`, and sections 2 and 4 above. Real client records must not be shared outside private channels.

## 8. Sign-off (blank, to be completed by humans)

| Item | Decision | By | Date |
|---|---|---|---|
| Statement version 1 acceptable as is |  |  |  |
| Adopt version 2 (which options) |  |  |  |
| Agreement text approved |  |  |  |
| Portal terms and privacy notices approved |  |  |  |
| Public-form notice and consent wording approved |  |  |  |
| Retention periods approved |  |  |  |
