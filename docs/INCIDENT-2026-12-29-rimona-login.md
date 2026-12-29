# Incident 2026-12-29: client could not sign in ("Wrong email or password", no reset e-mail)

**Status: resolved. No customer data was changed. Nothing was sent to the client by PageLoom.**

## Root cause
The client had no sign-in account: her personal invitation was still `pending` (never claimed) and Firebase Auth had no user for her e-mail.
With e-mail enumeration protection on, Firebase answers a sign-in for a non-existent account with the same "wrong e-mail or password" and sends no reset mail.
The invitation token lived only in page memory, so a refresh, a new tab or the e-mail-verification round trip dropped her on the plain sign-in form instead of "create account".
Evidence: Identity Toolkit lookup for her e-mail returned no user; the invitation doc was `pending`; Cloud Run logs showed page loads but no claim/sign-up activity; Identity Platform request logging is not enabled, so her exact steps cannot be reconstructed.

## Fixes (PR 164 hint under the review button; PR 169, 170)
- The invitation is kept in this browser (`localStorage`, key `pl_invite`, JSON with timestamp) until the portal gives a final answer; dropped after 7 days, when malformed/future-dated, replaced by a newer link; kept across sign-up (which signs out until verification).
- Client sign-in screen explains that a first-time client must open the personal invitation link.
- `createInvitation` accepts optional `ttlDays` (1..30, default 7).
- Deployed: portal-api `portal-api-00020-2s8` (commit `af54828`). Rollback: `portal-api-00019-wb2`.

## Production changes (all approved in the current turn)
- 2026-12-29: new 30-day invitation for the existing client record (tenant `faff8d8f-...`), created by a **direct Firestore write** (same shape as `createInvitation`), createdBy `ops:replacement-2026-12-29`. The previous pending invitation was marked `revoked` (not deleted) after the new one was read back and verified.
- **Missing standard audit event:** a direct write bypasses the API's audit call. Two retroactive `auditLog` entries were added and marked `retroactive: true`: `invite.create` (`M5iB23TAdzRTnWpBSrAH`) and `invite.revoke` (`neFqN1MMDPdj2IHu7FOZ`).
- The client's account, project, rounds and live site were not touched. Invitation link kept private (never committed or posted).

## Tests
- Full suite 58 files / 471 tests incl. secret scanner; tsc clean; main CI green on `af54828`.
- Real-browser end to end on emulators (synthetic data): 21/21 (refresh, new tab, sign-up, verification, wrong password, reset, sign-in/claim, replacement invitation, duplicate account/member/tenant checks).
- Production synthetic test on Demo 3 only (`portal-test5@pageloom.co.il`): link opens create-account, refresh and new tab keep it, one account, one membership (tenant Demo 3 only), invitation accepted, stored token cleared, password reset changed the password and sign-in worked.
- Cleanup (exact IDs verified first): Auth user `THlk0XXs9pUcu0KjlgWVZwAAwr62` and `members/THlk0XXs9pUcu0KjlgWVZwAAwr62` deleted; invitation `1ccd6576...4fbc` kept as `accepted` (trace). Members 6 -> 5.

## Known limits
- The invitation token at rest in `localStorage` is readable by script on the portal origin (XSS); mitigated by single use, expiry, e-mail binding and CSP.
- Reset/verification mail content and branding of the production mailbox were not read by the assistant.
- Identity Platform request logging is off: future login problems cannot be diagnosed from logs.
