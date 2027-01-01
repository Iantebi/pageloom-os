// External check of PageLoom's own public sites: certificate lifetime and baseline security headers.
// No credentials. Client addresses never go here (public repository); posture.ps1 reads those privately.
import tls from "node:tls";
import { pathToFileURL } from "node:url";

export const MIN_CERT_DAYS = 14;
export const REQUIRED_HEADERS = ["strict-transport-security", "x-content-type-options"];
export const DEFAULT_HOSTS = ["pageloom.co.il", "portal.pageloom.co.il"];

export function evaluate({ status, headers, certDays, host, finalUrl }) {
  const problems = [];
  // Status and headers belong to the final address, so a redirect elsewhere must not pass for this one.
  if (finalUrl) { const u = new URL(finalUrl); if (u.protocol !== "https:" || u.hostname !== host) problems.push(`redirects to ${u.protocol}//${u.hostname}`); }
  if (!(status >= 200 && status < 400)) problems.push(`HTTP ${status}`);
  if (!(certDays >= MIN_CERT_DAYS)) problems.push(`certificate expires in ${certDays} days`);
  for (const h of REQUIRED_HEADERS) if (!headers.has(h)) problems.push(`missing ${h}`);
  return problems;
}

const certDays = host => new Promise((resolve, reject) => {
  const s = tls.connect({ host, port: 443, servername: host, timeout: 15000 }, () => {
    const until = Date.parse(s.getPeerCertificate().valid_to);
    s.end(); resolve(Math.floor((until - Date.now()) / 86400000));
  });
  s.on("timeout", () => s.destroy(new Error("timeout")));
  s.on("error", reject);
});

export async function checkHost(host) {
  try {
    const [res, days] = await Promise.all([fetch(`https://${host}/`, { signal: AbortSignal.timeout(20000) }), certDays(host)]);
    return evaluate({ status: res.status, headers: res.headers, certDays: days, host, finalUrl: res.url });
  } catch (e) { return [`unreachable: ${e.cause?.code ?? e.message}`]; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hosts = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_HOSTS;
  let failed = false;
  for (const [i, problems] of (await Promise.all(hosts.map(checkHost))).entries()) {
    console.log(`${problems.length ? "FAIL" : "PASS"}  ${hosts[i]}${problems.length ? ": " + problems.join(", ") : ""}`);
    failed ||= problems.length > 0;
  }
  process.exitCode = failed ? 1 : 0;
}
