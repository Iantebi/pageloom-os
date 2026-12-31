/** Starts the review gate. All values come from the environment; there are no secrets. */
import { createGate } from "./review-gate.js";

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is required`); return v; };
createGate({ portalOrigin: need("PORTAL_ORIGIN"), publicOrigin: need("PUBLIC_ORIGIN"), tenantId: need("TENANT_ID"), siteId: need("SITE_ID"), sourceAppId: need("SOURCE_APP_ID"), staticDir: need("STATIC_DIR") })
  .listen(Number(process.env.PORT ?? 8080), process.env.HOST ?? "0.0.0.0", () => console.log("review gate listening"));
