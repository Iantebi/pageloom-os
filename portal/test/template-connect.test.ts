import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module (no types); its top level only runs in a page that has a document
import { planUpdates } from "../templates/landing-basic/pageloom-connect.js";

const dir = (f: string) => readFileSync(new URL(`../templates/landing-basic/${f}`, import.meta.url), "utf8");
const IMG = "9aa46030-0f6f-4481-9c2f-0a58f066dcb3";
const pubd = {
  version: 3,
  types: { headline: "text", subtitle: "text", hero: "image", ctaText: "text", cta: "link", aboutText: "text", seoTitle: "text" },
  values: { headline: "כותרת חדשה", subtitle: "", hero: { path: `v3/${IMG}.webp`, width: 600, height: 360 }, ctaText: "קבעו תור", cta: "https://example.test/book", aboutText: "על העסק", seoTitle: "SEO" },
};

describe("PageLoom connector (what goes where)", () => {
  it("maps published text, image and link; empty values are skipped so the template's sample content stays", () => {
    const u = planUpdates(pubd, "https://api.test", "S".repeat(32));
    expect(u.map((x: any) => x.key)).toEqual(["headline", "hero", "ctaText", "cta", "aboutText", "seoTitle"]);
    expect(u.find((x: any) => x.key === "hero")).toMatchObject({ kind: "image", value: `https://api.test/public/${"S".repeat(32)}/v3/${IMG}.webp`, width: 600, height: 360 });
    expect(u.find((x: any) => x.key === "cta")).toMatchObject({ kind: "link", value: "https://example.test/book" });
  });
  it("never uses an unsafe link scheme or an image path that is not a published image", () => {
    const bad = { types: { cta: "link", hero: "image" }, values: { cta: "javascript:alert(1)", hero: { path: "../../secret.webp" } } };
    expect(planUpdates(bad, "", "x")).toEqual([]);
    expect(planUpdates({ types: { cta: "link" }, values: { cta: "mailto:a@example.test" } }, "", "x")).toHaveLength(1);
    expect(planUpdates(null, "", "x")).toEqual([]);
  });
});

describe("the connector cannot change the template's design", () => {
  const js = dir("pageloom-connect.js"), html = dir("index.html");
  it("only sets text, image source/size and link target: no HTML parsing, no styles, classes, attributes or new elements", () => {
    for (const forbidden of ["innerHTML", "outerHTML", "insertAdjacent", ".style", "className", "classList", "setAttribute", "createElement", "document.write", "eval(", "new Function"]) expect(js, forbidden).not.toContain(forbidden);
    const assigned = [...js.matchAll(/\bel\.(\w+)\s*=/g)].map(m => m[1]);
    expect([...new Set(assigned)].sort()).toEqual(["height", "href", "src", "textContent", "width"]);
  });
  it("the design file has no behavior of its own beyond loading the connector, and every place it fills is a known field", () => {
    expect([...html.matchAll(/<script\b[^>]*>/g)].map(m => m[0])).toEqual(['<script type="module" src="pageloom-connect.js">']);
    const keys = new Set([...html.matchAll(/data-pl(?:-label-for)?="([A-Za-z0-9]+)"/g)].map(m => m[1]));
    expect([...keys].sort()).toEqual(["aboutText", "cta", "ctaText", "headline", "hero", "subtitle"]);
  });
});
