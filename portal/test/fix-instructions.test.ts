import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module
import { attachmentFileName, buildFixInstructions, isOpenRequest, needsClarification } from "../public/fix-instructions.js";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const A1 = "a5b1b0c0-0000-4000-8000-000000000001";
const items = [
  { number: 1, type: "replace", locator: { page: "/", elementId: "hero-image", tag: "img", imageSrc: "https://x.test/img/hero.jpg?w=800" }, comment: "להחליף לתמונה המצורפת", replacementText: null, attachments: [A1], adminStatus: "new", adminNote: null },
  { number: 2, type: "replace", locator: { page: "/", elementId: "hero-title", tag: "h1", textSnapshot: "Life is loud. Find space for your story." }, comment: "", replacementText: "זמן לסיפור שלך", attachments: [], adminStatus: "in_progress", adminNote: "מחכה לאישור הנוסח" },
  { number: 3, type: "remove", locator: { page: "/privacy", tag: "div", textSnapshot: "Cookie notice" }, comment: "", replacementText: null, attachments: [], adminStatus: "new", adminNote: null },
  { number: 4, type: "add", locator: { page: "/", tag: "section", fingerprint: "f" }, comment: "", replacementText: null, attachments: [], adminStatus: "new", adminNote: null },
  { number: 5, type: "correct", locator: { page: "/", tag: "p", textSnapshot: "Handcrafted" }, comment: "שגיאת כתיב", replacementText: null, attachments: [], adminStatus: "done", adminNote: null },
  { number: 6, type: "correct", locator: { page: "/", tag: "p" }, comment: "מחוץ להיקף", replacementText: null, attachments: [], adminStatus: "out_of_scope", adminNote: "לא רלוונטי" },
];
const round = { number: 2, siteVersion: "demo2-v2" };

describe("copy fix instructions", () => {
  const text = buildFixInstructions({ tenantName: "PageLoom Demo 2 (דמה)", siteId: "main", round, items, lang: "he" });
  it("lists only OPEN requests with number, page, component, exact request, new text and files", () => {
    expect(isOpenRequest(items[4])).toBe(false); expect(isOpenRequest(items[5])).toBe(false);
    expect(text).toContain("סבב 2 · גרסה demo2-v2 · 4 בקשות פתוחות");
    expect(text).not.toContain("#5"); expect(text).not.toContain("#6");
    expect(text).toContain("#1 · החלפה"); expect(text).toContain("עמוד: /"); expect(text).toContain("רכיב: hero-image · תמונה hero.jpg");
    expect(text).toContain("בקשה: להחליף לתמונה המצורפת"); expect(text).toContain("קובץ מצורף: request-1-file-1");
    expect(text).toContain('טקסט חדש: "זמן לסיפור שלך"'); expect(text).toContain("הערת צוות: מחכה לאישור הנוסח");
    expect(text).not.toContain(A1);                                   // never an internal id or storage path
  });
  it("a short request is NOT unclear; only missing essential information is marked", () => {
    expect(needsClarification(items[2])).toBe(false);                 // "remove": the marked element is enough
    expect(needsClarification(items[1])).toBe(false);                 // new text only
    expect(needsClarification(items[0])).toBe(false);                 // a file only / comment
    expect(needsClarification(items[3])).toBe(true);                  // "add" with nothing to add
    expect((text.match(/צריך הבהרה/g) ?? []).length).toBe(1);
    expect(text.split("#4")[1]).toContain("צריך הבהרה"); expect(text.split("#3")[1]!.split("#4")[0]).not.toContain("צריך הבהרה");
    expect(text).toContain("להסיר את הרכיב");
  });
  it("English output, and an empty round", () => {
    expect(buildFixInstructions({ tenantName: "T", siteId: "main", round, items, lang: "en" })).toContain("4 open requests");
    expect(buildFixInstructions({ tenantName: "T", siteId: "main", round, items: [items[4]], lang: "he" })).toContain("אין בקשות פתוחות");
  });
  it("download names match the list", () => {
    expect(attachmentFileName(1, 0, "image/jpeg")).toBe("request-1-file-1.jpg"); expect(attachmentFileName(7, 1, "image/png")).toBe("request-7-file-2.png");
  });
  it("the board has the button, never writes a status when copying, and keeps 'done' manual", () => {
    const ui = pub("feedback-ui.js"); const copyBlock = ui.slice(ui.indexOf("const copy = h("), ui.indexOf("const pickRound"));
    expect(ui).toContain("T.copyFix"); expect(ui).toContain("attachmentFileName(it.number, idx, blob.type)");
    expect(copyBlock).toContain("navigator.clipboard.writeText"); expect(copyBlock).not.toMatch(/api\(\s*"(PUT|POST)"/);
  });
  it("prints a sample for the demo", () => { if (process.env.SHOW_FIX_SAMPLE) console.log("\n" + text); });
});

describe("copy fix instructions: wording", () => {
  it("a request that is only new text reads as an instruction", () => {
    expect(buildFixInstructions({ tenantName: "T", siteId: "main", round, items: [items[1]], lang: "he" })).toContain("בקשה: לבצע לפי הטקסט החדש");
  });
});

describe("copy fix instructions: singular", () => {
  it("one open request reads naturally in both languages", () => {
    expect(buildFixInstructions({ tenantName: "T", siteId: "main", round, items: [items[2]], lang: "he" })).toContain("בקשה פתוחה אחת");
    expect(buildFixInstructions({ tenantName: "T", siteId: "main", round, items: [items[2]], lang: "en" })).toContain("1 open request\n");
  });
});
