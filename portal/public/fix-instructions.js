// "Copy fix instructions": a readable work list of the OPEN requests of one review round, for the team to prepare the job.
// Pure text builder (no network, no status change): marking a request "done" stays a manual decision after the change was checked.
const L = {
  he: {
    head: (n, ver, count) => `סבב ${n}${ver ? ` · גרסה ${ver}` : ""} · ${count === 1 ? "בקשה פתוחה אחת" : `${count} בקשות פתוחות`}`,
    none: "אין בקשות פתוחות בסבב הזה.",
    types: { replace: "החלפה", add: "הוספה", remove: "הסרה", correct: "תיקון" },
    page: "עמוד", where: "רכיב", request: "בקשה", text: "טקסט חדש", file: "קובץ מצורף", noFile: "אין",
    fileNote: (n, name) => `${name} (קובץ ${n}, להורדה בלוח ליד הבקשה)`, clarify: "צריך הבהרה", clarifyWhy: "חסר מידע חיוני: לא נכתב מה לעשות ולא צורף טקסט או קובץ", removeAsk: "להסיר את הרכיב", useNew: "לבצע לפי הטקסט החדש",
    teamNote: "הערת צוות", status: "סטטוס", inProgress: "בטיפול", isNew: "חדש", unnamed: "(ללא טקסט)", imageEl: "תמונה", textEl: "טקסט",
  },
  en: {
    head: (n, ver, count) => `Round ${n}${ver ? ` · version ${ver}` : ""} · ${count === 1 ? "1 open request" : `${count} open requests`}`,
    none: "No open requests in this round.",
    types: { replace: "Replace", add: "Add", remove: "Remove", correct: "Correct" },
    page: "Page", where: "Element", request: "Request", text: "New text", file: "Attachment", noFile: "none",
    fileNote: (n, name) => `${name} (file ${n}, download on the board next to the request)`, clarify: "Needs clarification", clarifyWhy: "Essential information is missing: no instruction, new text or file", removeAsk: "Remove the element", useNew: "Apply the new text",
    teamNote: "Team note", status: "Status", inProgress: "In progress", isNew: "New", unnamed: "(no text)", imageEl: "image", textEl: "text",
  },
};

/** The file name the board's download button gives an attachment of a request, so the list and the downloads match. */
export const attachmentFileName = (itemNumber, index, mime) => `request-${itemNumber}-file-${index + 1}${{ "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" }[mime] || ""}`;

/** Only when something ESSENTIAL is missing: a short request is fine ("remove" needs nothing beyond the marked element). */
export const needsClarification = it => it.type !== "remove" && !String(it.comment || "").trim() && !String(it.replacementText || "").trim() && !(it.attachments || []).length;

export const isOpenRequest = it => it.adminStatus !== "done" && it.adminStatus !== "out_of_scope";

const component = (loc, T) => {
  if (!loc) return T.unnamed;
  const id = loc.elementId || (loc.tag ? `<${loc.tag}>` : "");
  const what = loc.imageSrc ? `${T.imageEl} ${String(loc.imageSrc).split("?")[0].split("/").pop().slice(0, 60)}` : (loc.textSnapshot ? `${T.textEl} "${String(loc.textSnapshot).replace(/\s+/g, " ").slice(0, 80)}"` : "");
  return [id, what].filter(Boolean).join(" · ") || T.unnamed;
};

/** items: the round's items as the portal returns them (number, type, locator, comment, replacementText, attachments[], adminStatus, adminNote). */
export function buildFixInstructions({ tenantName, siteId, round, items, lang = "he" }) {
  const T = L[lang] || L.he, open = items.filter(isOpenRequest);
  const out = [`${tenantName} / ${siteId}`, T.head(round.number, round.siteVersion, open.length), ""];
  if (!open.length) return [...out, T.none].join("\n");
  for (const it of open) {
    const loc = it.locator || {}, files = it.attachments || [];
    out.push(`#${it.number} · ${T.types[it.type] || it.type}`);
    out.push(`  ${T.page}: ${loc.page || "/"}`);
    out.push(`  ${T.where}: ${component(loc, T)}`);
    out.push(`  ${T.request}: ${String(it.comment || "").trim() || (it.type === "remove" ? T.removeAsk : String(it.replacementText || "").trim() ? T.useNew : T.unnamed)}`);
    if (String(it.replacementText || "").trim()) out.push(`  ${T.text}: "${String(it.replacementText).trim()}"`);
    out.push(`  ${T.file}: ${files.length ? files.map((_, i) => T.fileNote(i + 1, `request-${it.number}-file-${i + 1}`)).join("; ") : T.noFile}`);
    if (it.adminStatus === "in_progress") out.push(`  ${T.status}: ${T.inProgress}`);
    if (String(it.adminNote || "").trim()) out.push(`  ${T.teamNote}: ${String(it.adminNote).trim()}`);
    if (needsClarification(it)) out.push(`  ⚠ ${T.clarify}: ${T.clarifyWhy}`);
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}
