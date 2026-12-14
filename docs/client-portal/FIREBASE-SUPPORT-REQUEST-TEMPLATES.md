# Firebase Support request: unlock email template editing (draft, to be sent by the owner)

Send from the project owner's Google account: Firebase Console, `pageloom-portal-prod`, Help, Contact support (or Google Cloud Support if a support plan exists). No secrets are included below.

**Subject:** Email template updates unavailable for project pageloom-portal-prod (Authentication with Identity Platform)

**Body:**

Hello,

In project `pageloom-portal-prod` (project number 528826610064), Authentication (Identity Platform), Templates, the console shows: "Email template updates are currently unavailable for this project. For assistance with template changes, contact Firebase Support."

What I tried (2026-12-14, signed in as the project owner): editing the sender name and subject of "Email address verification" returns "An error occurred updating the email template"; the Message field is locked; changing the template language to Hebrew saves without an error but remains English. The Admin REST API returns `EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`.

Request: please enable email template customization (verification, password reset, email change, multi-factor enrollment notification) for this project, or tell us what condition blocks it (for example billing, abuse protection or account verification) and how to resolve it.

Why: the project serves a Hebrew right-to-left client portal; end users receive the default English emails. We need Hebrew subject and body text and a sender name of "PageLoom". No sign-in or security settings will be weakened.

Thank you,
PageLoom

---
After it is unlocked: tell the assistant, then paste the texts from `EMAIL-TEMPLATES-HE.md` and run one reset-email check (approval phrase `APPROVE PORTAL PROD: EMAIL TEMPLATES` in that message).
