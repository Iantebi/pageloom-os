// Runs INSIDE the scan image during the build (SCAN_SELFTEST=1): proves clamd + the real scanner path work before anything is pushed.
// The EICAR test string is assembled at run time so this file itself is never flagged by antivirus tools.
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { createClamdScanner } from "./src/clamav-scanner.js";
import { assertFreshAtBuild, dateStamp, parseClamdSignatureDate } from "./scan-age.mjs";

const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
const scanner = createClamdScanner({ timeoutMs: 30_000 });
const clean = await scanner.scan(Buffer.from("an ordinary harmless text"));
const bad = await scanner.scan(Buffer.from(eicar));
const built = readFileSync("/etc/clamav/signatures-built-at", "utf8").trim();
console.log(`signatures built at: ${built}`);
console.log(`clean sample -> ${clean.verdict}; EICAR sample -> ${bad.verdict}${bad.verdict === "infected" ? ` (${bad.signature})` : ""}`);
if (clean.verdict !== "clean" || bad.verdict !== "infected") { console.error("SELFTEST FAILED"); process.exit(1); }
// Freshness gate: the date of the database clamd actually LOADED, not the time the image was built.
const version = await new Promise<string>((resolve, reject) => {
  let reply = "";
  const sock = connect({ host: "127.0.0.1", port: 3310 }, () => sock.write("zVERSION\0"));
  sock.setTimeout(30_000, () => sock.destroy(new Error("clamd VERSION timeout")));
  sock.on("data", c => { reply += c.toString("utf8"); });
  sock.on("error", reject);
  sock.on("end", () => resolve(reply));
});
const signatureDate = parseClamdSignatureDate(version);
assertFreshAtBuild(signatureDate); // throws -> non-zero exit -> nothing is pushed
console.log(`SIGNATURE_DATE=${dateStamp(signatureDate)}`); // read by cloudbuild-scan.yaml to tag the image
console.log("SELFTEST OK");
