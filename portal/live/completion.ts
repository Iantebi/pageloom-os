/**
 * Turns "the process silently ended" into a loud failure. In the first live run a cleanup operation never completed,
 * Node simply ran out of work and exited with code 0 without ever printing a result. Two guards:
 *  - guardCompletion: if the event loop empties before markDone() was called, print an error and exit with code 4;
 *  - startWatchdog:   if the run takes longer than a hard limit while something keeps the loop alive, exit with code 5.
 * Both leave the on-disk journal untouched, so the run can be resumed.
 */
export function guardCompletion(label: string): () => void {
  let finished = false;
  process.on("beforeExit", () => {
    if (finished) return;
    console.error(`${label}: the process ran out of work WITHOUT finishing (an operation never completed). Treat this run as FAILED and resume the cleanup.`);
    process.exitCode = 4;
  });
  return () => { finished = true; };
}

export function startWatchdog(ms: number, label: string): () => void {
  const t = setTimeout(() => { console.error(`${label}: watchdog fired after ${Math.round(ms / 1000)} s. Treat this run as FAILED and resume the cleanup.`); process.exit(5); }, ms);
  t.unref(); // never keeps an otherwise-idle process alive (the idle case is handled by guardCompletion)
  return () => clearTimeout(t);
}
