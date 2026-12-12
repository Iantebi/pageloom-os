// Preloaded into child processes (NODE_OPTIONS=--require): records and BLOCKS every non-loopback TCP/TLS connection
// attempt. Loopback is passed through (tsx uses it internally). Used to prove that a refusal happens before ANY network
// use, and to see exactly which remote hosts a script tries first.
const net = require("node:net"), fs = require("node:fs");
const log = process.env.BLOCK_NET_LOG, orig = net.Socket.prototype.connect;
const loopback = h => h === "localhost" || h === "::1" || h === "[::1]" || h === "0.0.0.0" || /^127\./.test(h);
net.Socket.prototype.connect = function (...args) {
  const a = args[0]; let host;
  if (a && typeof a === "object") { if (a.path) return orig.apply(this, args); host = a.host || "localhost"; }
  else if (typeof a === "string" && !/^\d+$/.test(a)) return orig.apply(this, args);
  else host = typeof args[1] === "string" ? args[1] : "localhost";
  if (loopback(host)) return orig.apply(this, args);
  try { fs.appendFileSync(log, host + "\n"); } catch {}
  const err = new Error("BLOCKED " + host); process.nextTick(() => this.destroy(err)); return this;
};
