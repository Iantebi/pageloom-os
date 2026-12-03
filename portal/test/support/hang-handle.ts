// A hang while something keeps the process alive (a timer): only the watchdog can end it.
import { guardCompletion, startWatchdog } from "../../live/completion.js";
const done = guardCompletion("test-run"); startWatchdog(400, "test-run");
setInterval(() => { /* keeps the loop alive */ }, 1000);
new Promise<void>(() => { /* never settles */ }).then(done);
