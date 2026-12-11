import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { onboardClient, templateSchema } from "../src/onboard.js";
import { db, resetAll } from "./helpers.js";

/** The DEAR•RA•MONA template: its content is client material kept out of git, so the page checks run only where it was built locally. */
const dist = new URL("../templates/dear-ra-mona/dist/index.html", import.meta.url);
const built = existsSync(dist);

describe("dear-ra-mona schema (committed)", () => {
  it("is exactly the five agreed places, with the hero as the only image and protected nothing extra", () => {
    const s = templateSchema("dear-ra-mona") as Record<string, { type: string; clientEditable: boolean }>;
    expect(Object.keys(s).sort()).toEqual(["aboutText", "ctaText", "headline", "hero", "subtitle"]);
    expect(Object.entries(s).filter(([, d]) => d.type === "image").map(([k]) => k)).toEqual(["hero"]);
    expect(Object.values(s).every(d => d.clientEditable)).toBe(true);
  });
  it("opens a tenant from it (schema accepted by provisioning)", async () => {
    await resetAll();
    const r = await onboardClient({ name: "לקוחה לבדיקה", email: "dear-test@example.test", template: "dear-ra-mona", baseUrl: "http://127.0.0.1:8787", idempotencyKey: "dear-template-0001" });
    expect(Object.keys((await db.doc(`tenants/${r.tenantId}/sites/main`).get()).data()!.schema).sort()).toEqual(["aboutText", "ctaText", "headline", "hero", "subtitle"]);
  });
});

describe.skipIf(!built)("dear-ra-mona built page (local only)", () => {
  const html = built ? readFileSync(dist, "utf8") : "";
  it("carries exactly the five marks and only the connector script", () => {
    const keys = [...html.matchAll(/data-pl(?:-label-for)?="([A-Za-z]+)"/g)].map(m => m[1]).sort();
    expect(keys).toEqual(["aboutText", "ctaText", "headline", "hero", "subtitle"]);
    expect([...html.matchAll(/<script[^>]*>/g)].map(m => m[0])).toEqual(['<script type="module" src="pageloom-connect.js">']);
  });
  it("is self-contained: no client-host (Base44) URL, every picture is a local file that exists", () => {
    expect(html).not.toMatch(/base44|cloudfront/i);
    const imgs = [...html.matchAll(/src="(img\/[A-Za-z0-9]+\.webp)"/g)].map(m => m[1]!);
    expect(imgs.length).toBe(7);
    for (const i of imgs) expect(existsSync(new URL(`../templates/dear-ra-mona/dist/${i}`, import.meta.url)), i).toBe(true);
  });
  it("keeps every button target unmarked: WhatsApp, phone, mail and Instagram links carry no data-pl", () => {
    const anchors = [...html.matchAll(/<a [^>]*>/g)].map(m => m[0]);
    for (const a of anchors.filter(a => /wa\.me|tel:|mailto:|instagram\.com|href="#contact"/.test(a))) expect(a, a.slice(0, 80)).not.toMatch(/data-pl/);
    expect(anchors.filter(a => /wa\.me/.test(a)).length).toBeGreaterThan(0);
    expect(anchors.some(a => /tel:/.test(a))).toBe(true);
  });
});
