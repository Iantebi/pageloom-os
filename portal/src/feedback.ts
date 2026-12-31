import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { audit } from "./audit.js";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import { approverUids, identityOf } from "./feedback-approvers.js";
import type { Principal } from "./types.js";

/**
 * Visual-feedback module (phase 1: data model, authorization, server-side round lock, approval record).
 *
 *   tenants/{t}/feedback/{siteId}                         { maxRounds, roundsOpened }
 *   tenants/{t}/feedback/{siteId}/rounds/{n}               round 1..maxRounds: open -> submitted -> in_progress -> completed
 *   tenants/{t}/feedback/{siteId}/rounds/{n}/items/{id}    one numbered marker with its locator, text and attachment ids
 *   tenants/{t}/feedback/{siteId}/approval/final           create-only final client approval
 *
 * Every rule below is enforced in a transaction on the server. The browser never reads or writes these documents
 * (Firestore is deny-all to clients), and nothing in a request body can name a tenant, a status or a number.
 * Free text is plain text: it must be rendered with textContent, never as HTML.
 */
export const FEEDBACK_LIMITS = { maxRounds: 2, maxItemsPerRound: 500, maxAttachmentsPerItem: 5 } as const;
/** Approval statements by version. Version 1 is kept so records approved under it still verify; new approvals use the current version. Shown in the UI and written (exact text) into the record. */
export const APPROVAL_STATEMENTS = {
  "1": { he: "אני מאשר/ת שעברתי על האתר, שכל הבקשות שלי בסבבי התיקונים שנפתחו טופלו או הוכרעו, ושהאתר מאושר בגרסתו הנוכחית. לאחר האישור לא ייפתחו סבבי תיקונים נוספים במסגרת ההסכם.", en: "I confirm that I have reviewed the website, that my requests in the revision rounds that were opened were handled or settled, and that the website is approved in its current version. No further revision rounds will be opened under the agreement after approval." },
  "2": {
    he: "אני מאשר/ת שעברתי על האתר ושהוא מאושר בגרסתו הנוכחית, ושהבקשות שלי בסבבי התיקונים טופלו או הוכרעו. לאחר האישור לא ייפתחו סבבי תיקונים נוספים. אישור זה אינו מאשר פרסום; ההרשאה לפרסם ניתנת בנפרד. PageLoom ממשיכה לתקן טעויות שלה.",
    en: "I confirm that I have reviewed the website and approve it in its current version, and that my requests in the revision rounds were handled or settled. No further revision rounds will be opened after approval. This approval does not authorize publishing; that is given separately. PageLoom remains responsible for fixing its own mistakes."
  }
} as const;
export const APPROVAL_STATEMENT_VERSION = "2";
export const APPROVAL_STATEMENT = APPROVAL_STATEMENTS[APPROVAL_STATEMENT_VERSION];
/** Separate, later authorization to connect the domain and publish. Approving the website never implies it. */
export const PUBLISH_STATEMENT_VERSION = "1";
export const PUBLISH_STATEMENT = {
  he: "אני מאשר/ת ל-PageLoom לחבר את הדומיין ולפרסם את האתר בגרסה שאושרה.",
  en: "I authorize PageLoom to connect the domain and publish the website in the version that was approved."
} as const;
/** Tamper-evidence digest. Version 1: tenant, site, rounds, version. Version 2 and later also covers the exact statement text. */
export const approvalDigest = (t: string, s: string, record: unknown, version: string) =>
  createHash("sha256").update(JSON.stringify(version === "1" ? { t, s, record, statementVersion: version } : { t, s, record, statementVersion: version, statement: APPROVAL_STATEMENTS[version as "2"] ?? null })).digest("hex");

/** Notification when a client submits a round. Default: one structured log line (the log-based alert to the existing email channel picks it up). Never fails the submit. */
export type RoundSubmittedEvent = { tenantId: string; siteId: string; round: number; items: number; at: string };
let notifier: (e: RoundSubmittedEvent) => void | Promise<void> = e => { console.log(JSON.stringify({ severity: "NOTICE", event: "feedback.round_submitted", ...e })); };
export const setFeedbackNotifier = (fn: typeof notifier) => { notifier = fn; };
/** Notification when the final approval is recorded. Same mechanism: one structured log line, never fails the approval. No names, emails or digests in it. */
export type ApprovalEvent = { tenantId: string; siteId: string; rounds: number; at: string };
let approvalNotifier: (e: ApprovalEvent) => void | Promise<void> = e => { console.log(JSON.stringify({ severity: "NOTICE", event: "feedback.approved", ...e })); };
export const setApprovalNotifier = (fn: typeof approvalNotifier) => { approvalNotifier = fn; };
/** Hash of a round's items (id + revision): written at submit, recomputed by the export to prove nothing changed afterwards. */
export const hashItems = (docs: { id: string; data: () => FirebaseFirestore.DocumentData }[]) => createHash("sha256").update(docs.map(d => `${d.id}:${d.data().revision}`).sort().join("|")).digest("hex");

const clean = (max: number) => z.string().max(max).transform(s => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim());
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const locator = z.object({
  page: z.string().regex(/^\/[^\s<>"'\\]{0,299}$/),
  /** `data-pl-id` declared by the site, when it has one (preferred, stable across edits). */
  elementId: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/).optional(),
  /** Fallback when the site declares no id: section anchor + tag + ordinal + text/image hash, built by the overlay. */
  fingerprint: z.string().min(1).max(200),
  tag: z.string().regex(/^[a-z][a-z0-9-]{0,19}$/),
  textSnapshot: clean(300).optional(),
  imageSrc: z.string().max(500).optional(),
}).strict();

const itemBase = {
  type: z.enum(["replace", "add", "remove", "correct"]),
  locator,
  comment: clean(2000).default(""),
  replacementText: clean(2000).optional(),
  attachments: z.array(z.string().regex(ASSET_ID)).max(FEEDBACK_LIMITS.maxAttachmentsPerItem).default([]),
};
const needsContent = (v: { type: string; comment: string; replacementText?: string; attachments: string[] }) => v.type === "remove" || !!v.comment || !!v.replacementText || v.attachments.length > 0;
// clientId: chosen by the browser once per new note, so a repeated create (lost answer, reconnect) returns the same note instead of a second one.
export const itemInput = z.object({ ...itemBase, clientId: z.string().uuid().regex(/^[0-9a-f-]+$/).optional() }).strict().refine(needsContent, { message: "EMPTY_ITEM" });
export const itemUpdateInput = z.object({ ...itemBase, expectedRevision: z.number().int().min(1) }).strict().refine(needsContent, { message: "EMPTY_ITEM" });
const openInput = z.object({ siteVersion: clean(64).pipe(z.string().min(1)), scopeNote: clean(1000).optional() }).strict();
const statusInput = z.object({ status: z.enum(["new", "in_progress", "done", "needs_clarification", "out_of_scope"]), note: clean(300).optional() }).strict()
  .refine(v => v.status !== "out_of_scope" || !!v.note, { message: "NOTE_REQUIRED" });
const approveInput = z.object({ confirm: z.literal(true), statementVersion: z.literal(APPROVAL_STATEMENT_VERSION) }).strict();
const publishInput = z.object({ confirm: z.literal(true), statementVersion: z.literal(PUBLISH_STATEMENT_VERSION) }).strict();

type RoundStatus = "open" | "submitted" | "in_progress" | "completed";
interface Round { startedAt?: string; number: number; status: RoundStatus; siteVersion: string; scopeNote: string | null; openedBy: string; openedAt: string; nextNumber: number; itemCount: number; submittedAt?: string; submittedBy?: string; itemsHash?: string; completedAt?: string; completedBy?: string }
interface FbSite { maxRounds: number; roundsOpened: number }

/**
 * Writers on one round contend on its counters (and a submit reads every item), so a burst of autosaves can make a transaction
 * abort or be closed under it. More SDK attempts, plus a short jittered retry for the transient codes the SDK does not retry itself
 * (ABORTED, DEADLINE_EXCEEDED, UNAVAILABLE and "Transaction is invalid or closed"). The callback re-reads everything on every attempt,
 * so a retry is safe; business refusals (ContentError) are never transient and are rethrown at once.
 */
async function txn<T>(fn: (tx: FirebaseFirestore.Transaction) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await db.runTransaction(fn, { maxAttempts: 25 }); }
    catch (e) {
      const { code, message } = e as { code?: number; message?: string };
      const transient = code === 10 || code === 4 || code === 14 || (code === 3 && /Transaction is invalid or closed/.test(message ?? ""));
      if (!transient || attempt >= 6) throw e;
      await new Promise(r => setTimeout(r, 50 * attempt + Math.random() * 150));
    }
  }
}
const base = (t: string, s: string) => `tenants/${t}/feedback/${s}`;
const roundRef = (t: string, s: string, n: number) => db.doc(`${base(t, s)}/rounds/${n}`);
const approvalRef = (t: string, s: string) => db.doc(`${base(t, s)}/approval/final`);
const publishRef = (t: string, s: string) => db.doc(`${base(t, s)}/approval/publish`);
const now = () => new Date().toISOString();
const notFound = () => new ContentError(404, "NOT_FOUND", "Not found");

export function parseRound(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > FEEDBACK_LIMITS.maxRounds) throw notFound();
  return n;
}
const parseItemId = (raw: unknown) => { const id = String(raw ?? ""); if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound(); return id; };

/** Summary of a round without any per-item data. */
const summary = (r: Round) => ({ startedAt: r.startedAt ?? null,  number: r.number, status: r.status, siteVersion: r.siteVersion, scopeNote: r.scopeNote, itemCount: r.itemCount, openedAt: r.openedAt, submittedAt: r.submittedAt ?? null, completedAt: r.completedAt ?? null });

export async function getFeedback(t: string, s: string, p?: Principal) {
  const origins = (await db.doc(`tenants/${t}/sites/${s}`).get()).data()?.allowedOrigins;
  const designated = approverUids((await db.doc(`tenants/${t}`).get()).data());
  const fb = (await db.doc(base(t, s)).get()).data() as FbSite | undefined;
  const rounds = (await db.collection(`${base(t, s)}/rounds`).orderBy("number").get()).docs.map(d => summary(d.data() as Round));
  const approval = (await approvalRef(t, s).get()).data();
  const publish = (await publishRef(t, s).get()).data();
  return { publishAuthorization: publish ? { authorizedAt: publish.authorizedAt } : null, reviewOrigins: Array.isArray(origins) ? origins.filter((o): o is string => typeof o === "string") : [], maxRounds: fb?.maxRounds ?? FEEDBACK_LIMITS.maxRounds, roundsOpened: fb?.roundsOpened ?? 0, rounds, approversSet: designated.length > 0, canApprove: !!p && p.role === "client" && designated.includes(p.uid), approval: approval ? { approvedAt: approval.approvedAt, statementVersion: approval.statementVersion, digest: approval.digest } : null };
}

/** Staff opens round n. Round 1 any time; round n+1 only after round n is completed; never beyond maxRounds; never after approval. */
export async function openRound(t: string, s: string, p: Principal, body: unknown) {
  const input = openInput.parse(body);
  if (!(await db.doc(`tenants/${t}/sites/${s}`).get()).exists) throw notFound();
  return txn(async tx => {
    const fbRef = db.doc(base(t, s));
    const fb = ((await tx.get(fbRef)).data() as FbSite | undefined) ?? { maxRounds: FEEDBACK_LIMITS.maxRounds, roundsOpened: 0 };
    if ((await tx.get(approvalRef(t, s))).exists) throw new ContentError(409, "ALREADY_APPROVED", "The site was already approved");
    const n = fb.roundsOpened + 1;
    if (n > fb.maxRounds) throw new ContentError(409, "MAX_ROUNDS_REACHED", "All agreed revision rounds were used");
    if (n > 1) {
      const prev = (await tx.get(roundRef(t, s, n - 1))).data() as Round | undefined;
      if (prev?.status !== "completed") throw new ContentError(409, "PREVIOUS_ROUND_NOT_COMPLETED", "Complete the previous round first");
    }
    const round: Round = { number: n, status: "open", siteVersion: input.siteVersion, scopeNote: input.scopeNote ?? null, openedBy: p.uid, openedAt: now(), nextNumber: 1, itemCount: 0 };
    tx.set(roundRef(t, s, n), round);
    tx.set(fbRef, { maxRounds: fb.maxRounds, roundsOpened: n }, { merge: true });
    return summary(round);
  });
}

export async function listItems(t: string, s: string, n: number) {
  const round = (await roundRef(t, s, n).get()).data() as Round | undefined;
  if (!round) throw notFound();
  const items = (await roundRef(t, s, n).collection("items").orderBy("number").get()).docs.map(d => ({ id: d.id, ...d.data() }));
  return { round: summary(round), items };
}

/** The lock: every item write re-reads the round inside the transaction and refuses unless it is still open. */
async function openRoundOrThrow(tx: FirebaseFirestore.Transaction, t: string, s: string, n: number): Promise<Round> {
  const round = (await tx.get(roundRef(t, s, n))).data() as Round | undefined;
  if (!round) throw notFound();
  if (round.status !== "open") throw new ContentError(409, "ROUND_LOCKED", "This round was submitted and is locked");
  return round;
}

/**
 * Every attachment must be a CLEAN feedback attachment of THIS tenant and THIS site (a content-library image, another site's file, a
 * scan-failed/rejected/deleted upload or a foreign id all look "not available"), and listed once. Runs inside the item's transaction.
 */
async function checkAttachments(tx: FirebaseFirestore.Transaction, t: string, s: string, ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new ContentError(400, "INVALID_ATTACHMENT", "An attachment is listed twice");
  for (const id of ids) {
    const a = (await tx.get(db.doc(`tenants/${t}/assets/${id}`))).data();
    if (!a || a.kind !== "feedback" || a.siteId !== s || a.status !== "clean") throw new ContentError(400, "INVALID_ATTACHMENT", "Attachment is not available");
  }
}

export async function createItem(t: string, s: string, n: number, p: Principal, body: unknown) {
  const { clientId, ...input } = itemInput.parse(body);
  return txn(async tx => {
    const round = await openRoundOrThrow(tx, t, s, n);
    if (clientId) {
      const have = (await tx.get(roundRef(t, s, n).collection("items").doc(clientId))).data();
      if (have) return { id: clientId, ...have, replayed: true };
      if ((await tx.get(roundRef(t, s, n).collection("deleted").doc(clientId))).exists) throw new ContentError(409, "ITEM_DELETED", "This note was deleted"); // a late retry must not bring it back
    }
    // numbers are never reused, so this also bounds what create-and-delete cycles can leave behind
    if (round.itemCount >= FEEDBACK_LIMITS.maxItemsPerRound || round.nextNumber > 10 * FEEDBACK_LIMITS.maxItemsPerRound) throw new ContentError(409, "ITEM_LIMIT", "Too many items in this round");
    await checkAttachments(tx, t, s, input.attachments);
    const id = clientId ?? randomUUID(), at = now();
    const item = { number: round.nextNumber, round: n, siteVersion: round.siteVersion, ...input, replacementText: input.replacementText ?? null, revision: 1, adminStatus: "new", adminNote: null, createdBy: p.uid, createdAt: at, updatedAt: at };
    tx.create(roundRef(t, s, n).collection("items").doc(id), item);
    tx.update(roundRef(t, s, n), { nextNumber: round.nextNumber + 1, itemCount: round.itemCount + 1, ...(round.startedAt ? {} : { startedAt: at }) }); // first note = the client started
    if (!round.startedAt) console.log(JSON.stringify({ severity: "NOTICE", event: "feedback.round_started", tenantId: t, siteId: s, round: n, at }));
    return { id, ...item };
  });
}

/** Autosave target: full replace of the client-editable fields, guarded by the revision the client last saw. */
export async function updateItem(t: string, s: string, n: number, itemId: unknown, body: unknown) {
  const id = parseItemId(itemId);
  const { expectedRevision, ...fields } = itemUpdateInput.parse(body);
  return txn(async tx => {
    await openRoundOrThrow(tx, t, s, n);
    const ref = roundRef(t, s, n).collection("items").doc(id);
    const cur = (await tx.get(ref)).data();
    if (!cur) throw notFound();
    if (cur.revision !== expectedRevision) throw new ContentError(409, "REVISION_CONFLICT", "The item changed elsewhere; reload it");
    await checkAttachments(tx, t, s, fields.attachments);
    const next = { ...fields, replacementText: fields.replacementText ?? null, revision: expectedRevision + 1, updatedAt: now() };
    tx.update(ref, next);
    return { id, ...cur, ...next };
  });
}

const MAX_UNKNOWN_DELETES = 200; // ids that never arrived: enough for real lost answers, bounded against misuse
export async function deleteItem(t: string, s: string, n: number, itemId: unknown) {
  const id = parseItemId(itemId);
  const out = await txn(async tx => {
    const round = await openRoundOrThrow(tx, t, s, n);
    const ref = roundRef(t, s, n).collection("items").doc(id);
    // not there (yet): remember it all the same, so a create still on its way is refused
    if (!(await tx.get(ref)).exists) {
      if ((await tx.get(roundRef(t, s, n).collection("deleted").doc(id))).exists) return null; // already remembered: not counted twice
      const seen = (round as Round & { unknownDeletes?: number }).unknownDeletes ?? 0;
      // past the allowance, say so: a silent "not found" would let the caller think a late create is blocked
      if (seen >= MAX_UNKNOWN_DELETES) throw new ContentError(409, "TOO_MANY_DELETES", "Too many deletions of unknown notes");
      tx.set(roundRef(t, s, n).collection("deleted").doc(id), { at: now() }); tx.update(roundRef(t, s, n), { unknownDeletes: seen + 1 });
      return null;
    }
    tx.delete(ref);
    tx.set(roundRef(t, s, n).collection("deleted").doc(id), { at: now() });
    tx.update(roundRef(t, s, n), { itemCount: round.itemCount - 1 });
    return { id, deleted: true };
  });
  if (!out) throw notFound();
  return out;
}

/** Locks the round for the client. The hash covers every item id and revision, so later tampering is detectable. */
export async function submitRound(t: string, s: string, n: number, p: Principal) {
  const r = await txn(async tx => {
    const round = await openRoundOrThrow(tx, t, s, n);
    const items = await tx.get(roundRef(t, s, n).collection("items"));
    if (items.empty) throw new ContentError(400, "EMPTY_ROUND", "Add at least one item before submitting");
    const itemsHash = hashItems(items.docs);
    const submittedAt = now();
    tx.update(roundRef(t, s, n), { status: "submitted", submittedAt, submittedBy: p.uid, itemsHash });
    return { number: n, status: "submitted" as const, submittedAt, itemCount: items.size, itemsHash };
  });
  await audit({ actorUid: p.uid, tenantId: t, action: "feedback.round.submitted", outcome: "allowed", detail: { siteId: s, round: n, items: r.itemCount } });
  try { await notifier({ tenantId: t, siteId: s, round: n, items: r.itemCount, at: r.submittedAt }); } catch { /* a failed notification must never undo or fail a submitted round */ }
  return r;
}

/** Staff only, and only once the round is locked. The first status change moves the round to in_progress. */
export async function setItemStatus(t: string, s: string, n: number, itemId: unknown, p: Principal, body: unknown) {
  const id = parseItemId(itemId);
  const input = statusInput.parse(body);
  return txn(async tx => {
    const round = (await tx.get(roundRef(t, s, n))).data() as Round | undefined;
    if (!round) throw notFound();
    if (round.status !== "submitted" && round.status !== "in_progress") throw new ContentError(409, "ROUND_NOT_SUBMITTED", "Only submitted rounds can be worked on");
    const ref = roundRef(t, s, n).collection("items").doc(id);
    if (!(await tx.get(ref)).exists) throw notFound();
    tx.update(ref, { adminStatus: input.status, adminNote: input.note ?? null, statusBy: p.uid, statusAt: now() });
    if (round.status === "submitted") tx.update(roundRef(t, s, n), { status: "in_progress" });
    return { id, adminStatus: input.status };
  });
}

export async function completeRound(t: string, s: string, n: number, p: Principal) {
  const r = await txn(async tx => {
    const round = (await tx.get(roundRef(t, s, n))).data() as Round | undefined;
    if (!round) throw notFound();
    if (round.status !== "submitted" && round.status !== "in_progress") throw new ContentError(409, "ROUND_NOT_SUBMITTED", "Only submitted rounds can be completed");
    const items = await tx.get(roundRef(t, s, n).collection("items"));
    const open = items.docs.filter(d => !["done", "out_of_scope"].includes(d.data().adminStatus)).length;
    if (open > 0) throw new ContentError(409, "UNRESOLVED_ITEMS", `${open} item(s) are not resolved`);
    const completedAt = now();
    tx.update(roundRef(t, s, n), { status: "completed", completedAt, completedBy: p.uid });
    return { number: n, status: "completed" as const, completedAt };
  });
  await audit({ actorUid: p.uid, tenantId: t, action: "feedback.round.completed", outcome: "allowed", detail: { siteId: s, round: n } });
  return r;
}

/** Final client approval: create-only, only when the latest opened round is completed, with a digest over every round's items hash. */
export async function approve(t: string, s: string, p: Principal, body: unknown) {
  approveInput.parse(body);
  const who = await identityOf(p.uid); // name and email as they are right now, written into the record
  const r = await txn(async tx => {
    // Authority first: only a client the owner designated for this tenant may approve; with nobody designated, nobody can.
    const designated = approverUids((await tx.get(db.doc(`tenants/${t}`))).data());
    if (!designated.length) throw new ContentError(409, "NO_APPROVER_SET", "No approver has been designated for this site yet");
    if (!designated.includes(p.uid)) throw new ContentError(403, "NOT_AN_APPROVER", "Only a designated approver can approve this site");
    const fb = (await tx.get(db.doc(base(t, s)))).data() as FbSite | undefined;
    if (!fb || fb.roundsOpened < 1) throw new ContentError(409, "NO_ROUNDS", "There is nothing to approve yet");
    if ((await tx.get(approvalRef(t, s))).exists) throw new ContentError(409, "ALREADY_APPROVED", "Already approved");
    const rounds: Round[] = [];
    for (let n = 1; n <= fb.roundsOpened; n++) rounds.push(((await tx.get(roundRef(t, s, n))).data() as Round));
    if (rounds.at(-1)?.status !== "completed") throw new ContentError(409, "ROUNDS_NOT_COMPLETED", "The latest round must be completed first");
    const record = rounds.map(r => ({ number: r.number, siteVersion: r.siteVersion, itemCount: r.itemCount, itemsHash: r.itemsHash ?? "", completedAt: r.completedAt ?? "" }));
    const revisionHistory = rounds.map(r => ({ number: r.number, siteVersion: r.siteVersion, openedAt: r.openedAt, submittedAt: r.submittedAt ?? "", completedAt: r.completedAt ?? "", itemCount: r.itemCount }));
    const approvedAt = now();
    const digest = approvalDigest(t, s, record, APPROVAL_STATEMENT_VERSION);
    tx.create(approvalRef(t, s), { approvedBy: p.uid, approverName: who.name, approverEmail: who.email, role: p.role, approvedAt, statementVersion: APPROVAL_STATEMENT_VERSION, statementText: APPROVAL_STATEMENT, siteVersion: rounds.at(-1)?.siteVersion ?? "", revisionHistory, rounds: record, digest });
    return { approvedAt, digest, rounds: record.length };
  });
  await audit({ actorUid: p.uid, tenantId: t, action: "feedback.approved", outcome: "allowed", detail: { siteId: s, digest: r.digest } });
  try { await approvalNotifier({ tenantId: t, siteId: s, rounds: r.rounds, at: r.approvedAt }); } catch { /* a failed notification must never undo or fail a recorded approval */ }
  return r;
}

/** Authorization to connect the domain and publish: a separate, later, create-only record by a designated approver, tied to the approval's digest and the approved site version. Never implied by the approval. */
export async function authorizePublish(t: string, s: string, p: Principal, body: unknown) {
  publishInput.parse(body);
  const who = await identityOf(p.uid);
  const r = await txn(async tx => {
    const designated = approverUids((await tx.get(db.doc(`tenants/${t}`))).data());
    if (!designated.length) throw new ContentError(409, "NO_APPROVER_SET", "No approver has been designated for this site yet");
    if (!designated.includes(p.uid)) throw new ContentError(403, "NOT_AN_APPROVER", "Only a designated approver can authorize publishing");
    const ap = (await tx.get(approvalRef(t, s))).data();
    if (!ap) throw new ContentError(409, "NOT_APPROVED", "The website must be approved first");
    if ((await tx.get(publishRef(t, s))).exists) throw new ContentError(409, "ALREADY_AUTHORIZED", "Publishing was already authorized");
    const authorizedAt = now();
    tx.create(publishRef(t, s), { authorizedBy: p.uid, authorizerName: who.name, authorizerEmail: who.email, role: p.role, authorizedAt, statementVersion: PUBLISH_STATEMENT_VERSION, statementText: PUBLISH_STATEMENT, siteVersion: ap.siteVersion ?? "", approvalDigest: ap.digest });
    return { authorizedAt };
  });
  await audit({ actorUid: p.uid, tenantId: t, action: "feedback.publish_authorized", outcome: "allowed", detail: { siteId: s } });
  return r;
}
