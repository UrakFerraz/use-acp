#!/usr/bin/env node
import type { NewioAgent } from "../../backend/src/newio/contract.ts";
import { BackendClient, DEFAULT_API, readDaemonToken } from "./backend-client.ts";
import { NewioDaemon } from "./daemon.ts";
import { createNewioObservability, observabilityEndpoint } from "./observability.ts";

/**
 * The Newio connector, after Newio's `newio` CLI:
 *
 *   node demo/newio-connector/cli.ts daemon run [--log-level info|quiet]
 *   node demo/newio-connector/cli.ts agent list
 *   node demo/newio-connector/cli.ts agent start|stop|restart <username>
 *   node demo/newio-connector/cli.ts status
 *
 * Talks to the backend at NEWIO_API (default http://127.0.0.1:3010/api/newio) with the daemon
 * token the backend wrote to ~/.newio-demo/daemon-token. Configure agents in the demo's Agents
 * panel (Runtime tab); this process runs them, and reports their turns and context windows to the
 * same backend's observability (NEWIO_OBSERVABILITY_URL to send them elsewhere).
 */

const USAGE = `usage:
  newio-connector daemon run [--log-level info|quiet]
  newio-connector agent list
  newio-connector agent start|stop|restart <username>
  newio-connector status`;

async function main(argv: string[]): Promise<void> {
  const [group = "daemon", command = "run", target] = argv.filter((arg) => !arg.startsWith("--"));
  const quiet = argv.includes("quiet");
  const api = new BackendClient(DEFAULT_API, readDaemonToken());

  if (group === "daemon" && command === "run") {
    const log = (line: string) => {
      if (!quiet) console.error(`[newio-connector] ${line}`);
    };
    const daemon = new NewioDaemon({
      api,
      apiBase: DEFAULT_API,
      log,
      observability: createNewioObservability({ endpoint: observabilityEndpoint(DEFAULT_API) }),
      idleMs: process.env.NEWIO_IDLE_MS ? Number(process.env.NEWIO_IDLE_MS) : undefined,
      permissionMs: process.env.NEWIO_PERMISSION_MS
        ? Number(process.env.NEWIO_PERMISSION_MS)
        : undefined,
    });
    await daemon.start();
    log(`daemon running against ${DEFAULT_API}`);
    let closing = false;
    const shutdown = async (signal: string) => {
      if (closing) return;
      closing = true;
      log(`${signal}: stopping agents`);
      await daemon.stop();
      process.exit(0);
    };
    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    return;
  }

  const { agents } = await api.get<{ agents: NewioAgent[] }>("/agents");
  if (group === "status" || (group === "agent" && command === "list")) {
    if (agents.length === 0) {
      console.log("No agents with a runtime yet. Configure one in the Agents panel → Runtime.");
      return;
    }
    const rows = agents.map((agent) => [
      agent.id.slice(0, 8),
      agent.display_name,
      `@${agent.username}`,
      agent.runtime?.type ?? "-",
      agent.runtime?.status ?? "-",
      agent.runtime?.desired_state ?? "-",
      agent.runtime?.session_mode ?? "-",
    ]);
    const header = ["ID", "NAME", "USERNAME", "TYPE", "STATUS", "WANTED", "SESSION MODE"];
    const widths = header.map((h, i) =>
      Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
    );
    for (const row of [header, ...rows]) {
      console.log(row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join("  "));
    }
    return;
  }

  if (group === "agent" && ["start", "stop", "restart"].includes(command) && target) {
    const name = target.replace(/^@/, "").toLowerCase();
    const agent = agents.find(
      (a) => a.username.toLowerCase() === name || a.id === target || a.id.startsWith(target),
    );
    if (!agent) throw new Error(`No agent "${target}" with a runtime`);
    await api.post(`/agents/${agent.id}/control`, { action: command });
    console.log(`${command} sent to @${agent.username}`);
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(`newio-connector: ${error.message}`);
  process.exit(1);
});
