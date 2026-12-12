import { TARGET } from "./target.js";
/** Identity Toolkit REST helpers. Never log request bodies or tokens: return only what the checks need. */
export interface Endpoints { identity: string; securetoken: string; apiKey: string }
export interface RestResult { status: number; code?: string; [k: string]: unknown }

const netErr = (e: unknown) => { const c = (e as { cause?: { code?: string; message?: string } }).cause; return new Error(`network error: ${c?.code ?? c?.message ?? (e as Error).message}`); };
async function post(url: string, body: unknown, form = false): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(url, { method: "POST", headers: { referer: TARGET.web + "/", "content-type": form ? "application/x-www-form-urlencoded" : "application/json" }, body: form ? new URLSearchParams(body as Record<string, string>) : JSON.stringify(body) }).catch(e => { throw netErr(e); });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}
const errCode = (j: Record<string, unknown>) => (j.error as { message?: string } | undefined)?.message;

export async function signInPassword(e: Endpoints, email: string, password: string) {
  const { status, json } = await post(`${e.identity}/v1/accounts:signInWithPassword?key=${e.apiKey}`, { email, password, returnSecureToken: true });
  const info = (json.mfaInfo as { mfaEnrollmentId?: string }[] | undefined)?.[0];
  return { status, code: errCode(json), idToken: json.idToken as string | undefined, refreshToken: json.refreshToken as string | undefined, localId: json.localId as string | undefined, mfaPendingCredential: json.mfaPendingCredential as string | undefined, mfaEnrollmentId: info?.mfaEnrollmentId };
}
export async function mfaEnrollStart(e: Endpoints, idToken: string) {
  const { status, json } = await post(`${e.identity}/v2/accounts/mfaEnrollment:start?key=${e.apiKey}`, { idToken, totpEnrollmentInfo: {} });
  const t = json.totpSessionInfo as { sharedSecretKey?: string; verificationCodeLength?: number; periodSec?: number; hashingAlgorithm?: string; sessionInfo?: string } | undefined;
  return { status, code: errCode(json), secret: t?.sharedSecretKey, digits: t?.verificationCodeLength ?? 6, periodSec: t?.periodSec ?? 30, algo: t?.hashingAlgorithm ?? "SHA1", sessionInfo: t?.sessionInfo };
}
export async function mfaEnrollFinalize(e: Endpoints, idToken: string, sessionInfo: string, code: string) {
  const { status, json } = await post(`${e.identity}/v2/accounts/mfaEnrollment:finalize?key=${e.apiKey}`, { idToken, displayName: "livecheck", totpVerificationInfo: { sessionInfo, verificationCode: code } });
  return { status, code: errCode(json) };
}
export async function mfaSignInFinalize(e: Endpoints, pending: string, enrollmentId: string, code: string) {
  const { status, json } = await post(`${e.identity}/v2/accounts/mfaSignIn:finalize?key=${e.apiKey}`, { mfaPendingCredential: pending, mfaEnrollmentId: enrollmentId, totpVerificationInfo: { verificationCode: code } });
  return { status, code: errCode(json), idToken: json.idToken as string | undefined };
}
export async function refreshToken(e: Endpoints, token: string) {
  const { status, json } = await post(`${e.securetoken}/v1/token?key=${e.apiKey}`, { grant_type: "refresh_token", refresh_token: token }, true);
  return { status, code: errCode(json) };
}
