import { describe, expect, it } from "vitest";
import { liveProject, projectConfig, PILOT, PROD } from "../src/server-config.js";
import { GcsStore, type GcsBucket } from "../src/gcs-store.js";

describe("server-config", () => {
  it("accepts exactly the two allowed projects and requires the matching switch", () => {
    expect(liveProject({ GCLOUD_PROJECT: PROD, PORTAL_LIVE_PROJECT: PROD })).toBe(PROD);
    expect(liveProject({ GCLOUD_PROJECT: PILOT, PORTAL_LIVE_PILOT: PILOT })).toBe(PILOT);
    for (const env of [
      { GCLOUD_PROJECT: PROD }, { GCLOUD_PROJECT: PROD, PORTAL_LIVE_PROJECT: PILOT }, { GCLOUD_PROJECT: "pageloom-os-production", PORTAL_LIVE_PROJECT: "pageloom-os-production" },
      { GCLOUD_PROJECT: "demo-x", PORTAL_LIVE_PROJECT: "demo-x" }, {},
    ]) expect(() => liveProject(env as never)).toThrow();
  });
  it("derives per-project accounts and buckets; only prod uses a backup prefix", () => {
    const p = projectConfig(PROD);
    expect(p.apiAccount).toBe("portal-api@pageloom-portal-prod.iam.gserviceaccount.com");
    expect(p.buckets).toEqual({ quarantine: "pageloom-portal-prod-quarantine", clean: "pageloom-portal-prod-clean", published: "pageloom-portal-prod-published" });
    expect(p.backupPrefix).toBe("prod/");
    expect(projectConfig(PILOT).backupPrefix).toBe("");
    expect(() => projectConfig("pageloom-os-production")).toThrow();
  });
});

describe("GcsStore zone prefix", () => {
  const mk = () => {
    const names: string[] = [];
    const bucket = { file: (n: string) => ({ save: async () => { names.push(n); }, getMetadata: async () => [{ size: 1 }], delete: async () => { names.push("del:" + n); }, download: async () => [Buffer.from("x")], createReadStream: () => { throw new Error("x"); } }),
      getFiles: async (o: { prefix: string }) => { names.push("list:" + o.prefix); return [[{ name: o.prefix + "a.json" }]]; } } as unknown as GcsBucket;
    return { names, store: new GcsStore({ quarantine: "q-bucket", clean: "c-bucket", published: "p-bucket", backup: "b-bucket" }, () => bucket, { backup: "prod/" }) };
  };
  it("adds the prefix on write/delete/list and hides it from callers; other zones untouched", async () => {
    const { names, store } = mk();
    await store.put("backup", "t1/b1.json", Buffer.from("x"), "application/json");
    await store.delete("backup", "t1/b1.json");
    expect(await store.list("backup", "t1/")).toEqual(["t1/a.json"]);
    await store.put("clean", "t1/x.webp", Buffer.from("x"), "image/webp");
    expect(names).toEqual(["prod/t1/b1.json", "del:prod/t1/b1.json", "list:prod/t1/", "t1/x.webp"]);
  });
  it("rejects a malformed prefix", () => {
    expect(() => new GcsStore({ quarantine: "q-bucket", clean: "c-bucket", published: "p-bucket" }, undefined, { backup: "../x/" })).toThrow();
  });
});
