/**
 * Minimal, safe execution of the command descriptors built by gcloud-commands.mjs.
 *
 * On macOS/Linux it uses execFileSync with no shell, so no argument (a project id, bucket name or
 * export date) can ever be interpreted as shell syntax.
 *
 * On Windows `gcloud` is a `gcloud.cmd` batch file, which execFileSync cannot start without a
 * shell (it fails with `spawnSync gcloud ENOENT`). There the command runs through the shell, but
 * ONLY after every argument is checked against a strict allow-list of characters
 * (SAFE_ARG) - none of the characters cmd.exe treats specially (& | < > ^ % " ' ; ( ) space ...)
 * can appear, so the no-injection property is kept.
 */
import { execFileSync } from "node:child_process";

/** Letters, digits and the punctuation real gcloud arguments use (gs://b/p, --flag=value, project ids, dates). */
export const SAFE_ARG = /^[A-Za-z0-9_.:\/=@,+*-]+$/; // '*' is only a gcloud wildcard (gs://b/firestore/**); cmd.exe does not expand it in arguments

/**
 * Pure: how a descriptor is actually started on `platform`. Throws on any argument that is not
 * safe for the Windows shell path. Exported so the tests can prove both paths without gcloud.
 */
export function resolveInvocation({ command, args }, platform = process.platform) {
  if (platform !== "win32") return { file: command, args, options: {} };
  for (const value of [command, ...args]) {
    if (typeof value !== "string" || !SAFE_ARG.test(value)) {
      throw new Error(`Refusing to run: argument ${JSON.stringify(value)} contains characters that are not allowed on the Windows shell path.`);
    }
  }
  return { file: command === "gcloud" ? "gcloud.cmd" : command, args, options: { shell: true } };
}

export function runCommand(descriptor) {
  const { file, args, options } = resolveInvocation(descriptor);
  return execFileSync(file, args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024, ...options });
}

export function runJson(descriptor) {
  return JSON.parse(runCommand(descriptor));
}
