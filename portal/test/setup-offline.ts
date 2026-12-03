import net from "node:net";
import { afterAll } from "vitest";

/**
 * OFFLINE GUARD (independence proof). Every test file runs with all non-loopback TCP/TLS connections
 * refused. If any code path - ours or a dependency's - tries to reach the internet (Base44, a CDN,
 * a metadata server...), the attempt is recorded and the test file FAILS in afterAll.
 */
const attempts: string[] = [];
(globalThis as { __offline?: { attempts: string[] } }).__offline = { attempts };
const isLoopback = (h: string) => h === "localhost" || h === "::1" || h === "[::1]" || h === "0.0.0.0" || /^127\./.test(h);
const original = net.Socket.prototype.connect;

net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const a = args[0];
  let host: string | undefined;
  if (a && typeof a === "object") { const o = a as { host?: string; path?: string }; if (o.path) return (original as (...x: unknown[]) => net.Socket).apply(this, args); host = o.host; }
  else if (typeof a === "string" && !/^\d+$/.test(a)) return (original as (...x: unknown[]) => net.Socket).apply(this, args); // unix socket / named pipe
  else if (typeof args[1] === "string") host = args[1];
  if (host !== undefined && !isLoopback(host)) {
    attempts.push(host);
    const err = new Error(`OFFLINE GUARD: blocked connection to ${host}`);
    process.nextTick(() => this.destroy(err)); // after the caller has attached its error listeners
    return this;
  }
  return (original as (...x: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;

afterAll(() => {
  if (attempts.length) throw new Error(`OFFLINE GUARD: code tried to reach the network: ${[...new Set(attempts)].join(", ")}`);
});
