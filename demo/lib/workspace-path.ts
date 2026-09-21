import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

/**
 * Which folder a bridge runs an agent in.
 *
 * The agy and teams bridges used to prefer their `--workspace` launch flag over the `cwd` the
 * client sends, so the client could never point them anywhere else. The ACP spec says `cwd` is the
 * session's working directory, absolute, and that it must exist; this follows that, and keeps
 * `--workspace` as the default for when no `cwd` is given.
 *
 * Node-only and free of `src/` imports, because the bridges run under Node's type stripping and
 * cannot resolve a `.js` import of a `.ts` file (see demo/lib/timing-meta.ts).
 */

/** The message is written to be shown to the user, so the caller can pass it on as is. */
export function existingFolder(cwd: string): string {
  if (!isAbsolute(cwd)) {
    throw new Error(`cwd must be an absolute path, but received: ${cwd}`);
  }
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(cwd);
  } catch {
    throw new Error(`cwd does not exist on the machine running the agent: ${cwd}`);
  }
  if (!info.isDirectory()) throw new Error(`cwd is not a directory: ${cwd}`);
  return resolve(cwd);
}

/** The folder a session works in: the client's `cwd` when it sent one, else the launch default. */
export function sessionFolder(cwd: string | null | undefined, launch: string | undefined): string {
  if (cwd) return existingFolder(cwd);
  return resolve(launch ?? process.cwd());
}
