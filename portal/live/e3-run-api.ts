import { PILOT_PROJECT } from "./guard.js";
import { type Policy, hasInvoker, withInvoker } from "./e3-iam.js";

export const API_SA_MEMBER = `serviceAccount:portal-api@${PILOT_PROJECT}.iam.gserviceaccount.com`;
const SERVICE = `projects/${PILOT_PROJECT}/locations/europe-west1/services/portal-scan`;
type Client = { request<T>(o: { url: string; method?: string; data?: unknown }): Promise<{ data: T }> };

/** Reads/sets the IAM policy of the portal-scan SERVICE only (the one resource the temporary custom role is bound on). */
export function scanInvoker(client: Client) {
  const get = async () => (await client.request<Policy>({ url: `https://run.googleapis.com/v2/${SERVICE}:getIamPolicy` })).data;
  const set = async (policy: Policy) => (await client.request<Policy>({ url: `https://run.googleapis.com/v2/${SERVICE}:setIamPolicy`, method: "POST", data: { policy } })).data;
  return {
    get,
    present: async () => hasInvoker(await get(), API_SA_MEMBER),
    /** idempotent; uses the etag of the policy it just read, so a concurrent change fails instead of being overwritten */
    ensure: async (on: boolean) => { const p = await get(); if (hasInvoker(p, API_SA_MEMBER) === on) return false; await set(withInvoker(p, API_SA_MEMBER, on)); return true; },
  };
}
