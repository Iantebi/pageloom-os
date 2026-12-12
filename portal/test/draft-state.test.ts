import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain browser module (no types), also loaded by the screen
import { draftState } from "../public/status.js";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const schema = { headline: { type: "text" }, cta: { type: "link" }, hero: { type: "image" } };
const published = { version: 3, publishedAt: "2026-12-04T10:00:00.000Z", values: { headline: "שלום", cta: "", hero: "a1" } };

describe("draft vs published status (pure logic)", () => {
  it("never published: everything is a draft", () => {
    expect(draftState(schema, { headline: "x" }, null)).toEqual({ kind: "never", version: 0, publishedAt: null, changed: [] });
  });
  it("same as the published version: nothing to publish (a missing value equals an empty one)", () => {
    expect(draftState(schema, { headline: "שלום", hero: "a1" }, published)).toMatchObject({ kind: "same", version: 3, changed: [] });
  });
  it("changed: lists exactly the changed fields, in schema order, with the live version and date", () => {
    const s = draftState(schema, { headline: "חדש", cta: "https://x.test", hero: "a1" }, published);
    expect(s).toMatchObject({ kind: "changed", version: 3, publishedAt: "2026-12-04T10:00:00.000Z" });
    expect(s.changed).toEqual(["headline", "cta"]);
  });
  it("a change that is reverted by hand is no longer a change; a cleared image counts as a change", () => {
    expect(draftState(schema, { headline: "שלום", hero: "a1" }, published).kind).toBe("same");
    expect(draftState(schema, { headline: "שלום", hero: "" }, published).changed).toEqual(["hero"]);
  });
});

describe("draft vs published status, against the real API", () => {
  let api: Awaited<ReturnType<typeof startServer>>, client: { token: string };
  const S = "/api/tenants/tS/sites/main";
  beforeAll(async () => { await resetAll(); await seedTenant("tS"); client = await makeUser("c", { role: "client", tenantIds: ["tS"] }); api = await startServer(); });
  afterAll(async () => { await api.close(); });

  it("the screen can tell the three states from /content alone, across edit -> publish -> edit", async () => {
    const get = async () => (await api.call(client.token, "GET", `${S}/content`)).body.data;
    let c = await get();
    expect(draftState(c.schema, c.draft.values, c.published).kind).toBe("never");
    await api.call(client.token, "PUT", `${S}/draft`, { expectedVersion: c.draft.version, values: { headline: "ראשון" } });
    c = await get(); expect(draftState(c.schema, c.draft.values, c.published).kind).toBe("never");
    expect((await api.call(client.token, "POST", `${S}/publish`)).status).toBe(201);
    c = await get(); expect(draftState(c.schema, c.draft.values, c.published)).toMatchObject({ kind: "same", version: 1 });
    await api.call(client.token, "PUT", `${S}/draft`, { expectedVersion: c.draft.version, values: { headline: "שני" } });
    c = await get(); expect(draftState(c.schema, c.draft.values, c.published)).toMatchObject({ kind: "changed", version: 1, changed: ["headline"] });
  });
});

describe("draft vs published status on the screen", () => {
  const js = pub("app.js"), i18n = pub("i18n.js");
  it("shows the state with words and a symbol (not colour alone), per changed field, and recomputes on every edit", () => {
    expect(js).toContain('import { draftState } from "/status.js"');
    for (const sym of ["◐", "●", "✓"]) expect(js).toContain(sym);
    expect(js).toMatch(/previewFns\.push\(renderPrev, refreshState\)/);
    expect(js).toContain("fieldChanged"); expect(js).toContain("role: \"status\"");
    for (const k of ["stNever", "stChanged", "stSame", "stAreas", "fieldChanged", "nothingToPublish"]) expect(i18n.split(`${k}:`).length - 1, k).toBe(2);
  });
  it("the publish button is disabled (with a reason) when there is nothing to publish", () => {
    expect(js).toMatch(/pub\.disabled = st\.kind === "same"/); expect(js).toContain("nothingToPublish");
  });
  it("the status comes from what the server returned (published version), never from the browser's memory of a past publish", () => {
    expect(js).toContain("published = c.published");
  });
});
