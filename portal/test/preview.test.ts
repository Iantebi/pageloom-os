import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module (no types), also loaded by the screen; its top level needs no DOM
import { buildLanding, roleOf, safeHref } from "../public/preview.js";
import { uiCsp, UI_CSP } from "../src/ui.js";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const labelOf = (id: string) => `L:${id}`;
const schema = {
  headline: { type: "text", previewRole: "hero-title" }, subtitle: { type: "text" }, hero: { type: "image" },
  ctaText: { type: "text" }, cta: { type: "link" }, aboutText: { type: "text" }, seoTitle: { type: "text" },
  gallery1: { type: "image" }, site: { type: "link" },
};

describe("landing preview model (pure)", () => {
  it("puts each field in its place in the page: from previewRole, else from the usual field names", () => {
    expect(roleOf("headline", { type: "text", previewRole: "about-title" })).toBe("about-title");
    expect(roleOf("headline", { type: "text" })).toBe("hero-title");
    expect(roleOf("hero", { type: "image" })).toBe("hero-image");
    expect(roleOf("custom", { type: "image" })).toBe("gallery"); expect(roleOf("custom", { type: "text" })).toBe("section");
  });
  it("builds title, subtitle, image, button and sections from the current values (unsaved edits included)", () => {
    const m = buildLanding(schema, { headline: "שלום", subtitle: "תת", hero: "a1", ctaText: "קבע תור", cta: "https://x.test/book", aboutText: "על העסק", seoTitle: "SEO", gallery1: "a2", site: "https://y.test" }, labelOf);
    expect(m).toMatchObject({ title: "שלום", subtitle: "תת", image: "a1", ctaText: "קבע תור", ctaHref: "https://x.test/book", gallery: ["a2"] });
    expect(m.sections.map((s: any) => s.heading)).toEqual(["L:aboutText", "L:site"]); // SEO title (role none) never shows in the page
    expect(m.sections[1]).toMatchObject({ href: "https://y.test/", linkText: "https://y.test" });
  });
  it("empty values leave the place empty (the screen shows a placeholder), and no value means no button", () => {
    const m = buildLanding(schema, {}, labelOf);
    expect(m).toMatchObject({ title: "", image: "", ctaHref: null, sections: [], gallery: [] });
  });
  it("links are only https:, mailto: or tel: - anything else (javascript:, data:) is dropped, never rendered", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,<b>x</b>", "ftp://x.test", "not a url", "//x.test"]) {
      expect(safeHref(bad), bad).toBeNull();
      expect(buildLanding(schema, { cta: bad }, labelOf).ctaHref).toBeNull();
    }
    expect(safeHref("tel:+972501234567")).toBe("tel:+972501234567"); expect(safeHref("mailto:a@b.test")).toBe("mailto:a@b.test");
  });
  it("markup in a text value stays plain text in the model (the screen only ever sets textContent)", () => {
    expect(buildLanding(schema, { headline: "<img src=x onerror=alert(1)>" }, labelOf).title).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("landing preview on the screen (static checks; the look is checked in the browser run)", () => {
  const src = pub("preview.js"), app = pub("app.js"), i18n = pub("i18n.js"), css = pub("styles.css");
  it("the preview builds DOM with textContent only: no innerHTML, no insertAdjacentHTML, no document.write, no eval", () => {
    for (const bad of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) expect(src, bad).not.toContain(bad);
    expect(src).toContain("textContent"); expect(app).not.toContain("innerHTML");
  });
  it("images come only from the API as blob: URLs, links open safely, and no third-party address is in the preview code", () => {
    expect(src).toContain("ctx.loadBlob"); expect(src).toContain('rel = "noopener noreferrer"'); expect(src).not.toMatch(/https?:\/\/[a-z]/i);
  });
  it("the scaling code is live: no line comment can swallow the transform (it is what makes the desktop view fit the box)", () => {
    const line = src.split("\n").find(l => l.includes("frame.style.transform"))!;
    expect(line).toBeTruthy(); expect(line).not.toContain("//");
    expect(src.split("\n").find(l => l.includes("transformOrigin"))!).not.toContain("//");
  });
  it("the CSP does not need to change for it (no inline style attributes, no new hosts)", () => {
    expect(UI_CSP).toContain("img-src 'self' blob:"); expect(UI_CSP).toContain("style-src 'self'");
    expect(uiCsp({ apiKey: "k", authDomain: "d", projectId: "p" })).not.toContain("unsafe-inline");
    expect(src).not.toContain('setAttribute("style"'); expect(src).not.toContain("cssText");
  });
  it("there is a desktop/mobile switch with pressed state, a caption saying this is the draft, and the screen uses the new preview", () => {
    expect(src).toContain("aria-pressed"); expect(src).toContain("390"); expect(src).toContain("1200");
    expect(app).toContain('import { createPreview } from "/preview.js"'); expect(app).toContain("pv.update(schema, values)");
    for (const k of ["pvViewAs", "pvDesktop", "pvMobile", "pvCaption", "pvAria", "pvTitleEmpty", "pvImageEmpty", "pvCta"]) expect(i18n.split(`${k}:`).length - 1, k).toBe(2);
    expect(css).toContain(".landing.mobile");
  });
});
