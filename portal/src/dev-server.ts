// Local demo server: emulators + DUMMY data only (refuses non-demo projects via firebase.ts).
import { auth, db } from "./firebase.js";
import { createApp } from "./app.js";
import { MemoryStore, testMarkerScanner } from "./storage.js";
import type { Member, Schema } from "./types.js";

const schema: Schema = {
  headline: { type: "text", maxLength: 60, required: true, clientEditable: true, label: { he: "כותרת ראשית", en: "Main headline" } },
  hero: { type: "image", maxLength: 0, clientEditable: true, label: { he: "תמונה ראשית", en: "Hero image" } },
  cta: { type: "link", maxLength: 200, clientEditable: true, label: { he: "קישור לכפתור", en: "Button link" } },
  seoTitle: { type: "text", maxLength: 70, clientEditable: false, label: { he: "כותרת SEO", en: "SEO title" } },
};
for (const [id, name] of [["tA", "מספרת דמו א׳"], ["tB", "מסעדת דמו ב׳"], ["tC", "סטודיו דמו ג׳"]] as const) {
  await db.doc(`tenants/${id}`).set({ name });
  await db.doc(`tenants/${id}/sites/main`).set({ schema });
}
const users: [string, Member][] = [
  ["owner", { role: "owner", tenantIds: [] }], ["admin", { role: "admin", tenantIds: ["tA", "tB"] }],
  ["clienta", { role: "client", tenantIds: ["tA"] }], ["clientb", { role: "client", tenantIds: ["tB"] }], ["clientc", { role: "client", tenantIds: ["tC"] }],
];
for (const [name, m] of users) { const u = await auth.createUser({ email: `${name}@example.test`, password: "Dummy-pass-123!", emailVerified: true }); await db.doc(`members/${u.uid}`).set(m); }
const port = Number(process.env.PORTAL_PORT ?? 8787);
createApp({ store: new MemoryStore(), scanner: testMarkerScanner, devLogin: false, mfaMode: process.env.PORTAL_DEV_MFA === "staff" ? "staff" : "off" /* demo default: off; set PORTAL_DEV_MFA=staff to see the enrollment screen */, webAuth: { apiKey: "demo-api-key", authDomain: "localhost", projectId: "demo-pageloom-portal", emulatorHost: process.env.FIREBASE_AUTH_EMULATOR_HOST } }).listen(port, "127.0.0.1", () => console.log(`PORTAL DEMO http://127.0.0.1:${port}  (dummy users: owner|admin|clienta|clientb|clientc @example.test / Dummy-pass-123!)`));
