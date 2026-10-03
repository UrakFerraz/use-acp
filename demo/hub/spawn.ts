import { type ChildProcess, spawn } from "node:child_process";
import type { ChildHandlers, ChildLink } from "./hub-core.ts";

/**
 * An ACP agent as a child process speaking one JSON message per line on stdio. Shared by the hub
 * and the Newio connector (demo/newio-connector), which also gives each agent its own working
 * directory and environment.
 */

export interface SpawnOptions {
  cwd?: string;
  /** The child's whole environment; inherits this process's when absent */
  env?: NodeJS.ProcessEnv;
  /** Where the child's stderr goes; inherited (the terminal) when absent */
  onStderr?: (text: string) => void;
}

/** How long a stopped agent gets between SIGTERM and SIGKILL */
export const KILL_GRACE_MS = 5000;

export function spawnAgent(
  command: string[],
  handlers: ChildHandlers,
  log: (line: string) => void,
  running: Set<ChildProcess>,
  options: SpawnOptions = {},
): ChildLink {
  const [program, ...args] = command as [string, ...string[]];
  // Its own process group, so stopping the agent stops everything it started (npx, then the agent)
  const child: ChildProcess = spawn(program, args, {
    stdio: ["pipe", "pipe", options.onStderr ? "pipe" : "inherit"],
    detached: true,
    cwd: options.cwd,
    env: options.env,
  });
  if (options.onStderr) {
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", options.onStderr);
  }

  running.add(child);
  let exited = false;
  let buffered = "";
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    buffered += chunk;
    let newline = buffered.indexOf("\n");
    while (newline !== -1) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line) handlers.onMessage(line);
      newline = buffered.indexOf("\n");
    }
  });
  child.stdin?.on("error", () => {});
  child.on("error", (error) => {
    running.delete(child);
    log(`could not start "${command.join(" ")}": ${error.message}`);
    if (!exited) {
      exited = true;
      handlers.onExit();
    }
  });
  child.on("exit", () => {
    running.delete(child);
    if (exited) return;
    exited = true;
    handlers.onExit();
  });

  const signal = (name: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, name);
    } catch {
      // Already gone
    }
  };

  return {
    pid: child.pid,
    send: (text) => {
      child.stdin?.write(`${text}\n`);
    },
    kill: () => {
      if (exited) return;
      signal("SIGTERM");
      setTimeout(() => {
        if (!exited) signal("SIGKILL");
      }, KILL_GRACE_MS).unref();
    },
  };
}
