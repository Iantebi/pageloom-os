// Runs INSIDE the scan image during the build (SCAN_SELFTEST=1): proves clamd + the real scanner path work before anything is pushed.
// The EICAR test string is assembled at run time so this file itself is never flagged by antivirus tools.
import { readFileSync } from "node:fs";
import { createClamdScanner } from "./src/clamav-scanner.js";

const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
const scanner = createClamdScanner({ timeoutMs: 30_000 });
const clean = await scanner.scan(Buffer.from("an ordinary harmless text"));
const bad = await scanner.scan(Buffer.from(eicar));
const built = readFileSync("/etc/clamav/signatures-built-at", "utf8").trim();
console.log(`signatures built at: ${built}`);
console.log(`clean sample -> ${clean.verdict}; EICAR sample -> ${bad.verdict}${bad.verdict === "infected" ? ` (${bad.signature})` : ""}`);
if (clean.verdict !== "clean" || bad.verdict !== "infected") { console.error("SELFTEST FAILED"); process.exit(1); }
console.log("SELFTEST OK");
