import { guardCompletion, startWatchdog } from "../../live/completion.js";
const done = guardCompletion("test-run"), stop = startWatchdog(60_000, "test-run");
Promise.resolve().then(() => { stop(); done(); });
