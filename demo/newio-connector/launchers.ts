import path from "node:path";
import type { NewioRuntime } from "../../backend/src/newio/contract.ts";
import { AGENT_TYPE_OPTIONS } from "../lib/newio/agent-types.ts";

const REPO = path.resolve(import.meta.dirname, "../..");

/**
 * The command line that starts an agent: the runtime's own command when it has one (required
 * for `custom`), else its type's default from the Runtime tab's list. Like Newio's CLI, the
 * connector launches the program but never installs it.
 */
export function launchCommand(
  runtime: Pick<NewioRuntime, "type" | "command" | "args" | "cwd">,
): string[] {
  if (runtime.command) return [...splitCommand(runtime.command), ...runtime.args];
  const option = AGENT_TYPE_OPTIONS.find((o) => o.type === runtime.type);
  if (!option?.command) throw new Error(`No default command for agent type "${runtime.type}"`);
  const [program, ...rest] = splitCommand(option.command);
  if (!program) throw new Error(`Empty command for "${runtime.type}"`);
  // Bridges that live in this repo (agy, the scripted agent) run from here, whatever the cwd
  const args = rest.map((arg) => (arg.startsWith("demo/") ? path.join(REPO, arg) : arg));
  if (runtime.type === "agy")
    return [program, ...args, "--workspace", runtime.cwd, ...runtime.args];
  return [program, ...args, ...runtime.args];
}

/** Splits a command line on spaces, keeping quoted parts together */
export function splitCommand(line: string): string[] {
  const parts: string[] = [];
  for (const match of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    parts.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return parts;
}
