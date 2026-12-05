/**
 * The persistent ACP hub: a WebSocket in front of an agent that speaks ACP over stdio, like
 * `stdio-to-ws`, except that a page which names itself keeps its agent across reloads.
 *
 *   node demo/hub/cli.ts --port 3003 -- npx @agentclientprotocol/claude-agent-acp
 *
 * A socket with no client id gets an agent of its own that dies with it (what stdio-to-ws did). A
 * socket that offers the `acp.client.<id>` subprotocol is persistent: see hub-core.ts.
 * `GET /status` on the same port lists clients, agent pids, sessions and turns in flight.
 */
import { parseArgs } from "./args.ts";
import { describePortHolder, portInUseMessage } from "./port-holder.ts";
import { startHub } from "./server.ts";

let args: ReturnType<typeof parseArgs>;
try {
  args = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}

let running: Awaited<ReturnType<typeof startHub>>;
try {
  running = await startHub({
    port: args.port,
    host: args.host,
    command: args.command,
    idleTtlMs: args.idleTtlMs,
    quiet: args.quiet,
    guard: args.guard,
  });
} catch (error) {
  // Say what holds the port: most often it is this same hub, already running in another terminal
  const message =
    (error as NodeJS.ErrnoException).code === "EADDRINUSE"
      ? portInUseMessage(args.port, args.command, await describePortHolder(args.port, args.host))
      : (error as Error).message;
  console.error(`[hub] ${message}`);
  process.exit(1);
}
if (!args.quiet) {
  console.error(`[hub] listening on :${running.port} for "${args.command.join(" ")}"`);
  if (args.guard) console.error(`[hub] guarding every connection as ${args.guard}`);
}

let closing = false;
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    // close() returns once the agents have gone (or been SIGKILLed after their grace period)
    void running.close().finally(() => process.exit(0));
  });
}
