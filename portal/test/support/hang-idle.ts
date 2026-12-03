// An operation that never settles and nothing else keeps the loop alive: exactly the silent exit of the first live run.
import { guardCompletion } from "../../live/completion.js";
const done = guardCompletion("test-run");
new Promise<void>(() => { /* never settles */ }).then(done);
