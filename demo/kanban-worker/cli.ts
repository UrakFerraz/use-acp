#!/usr/bin/env node
import { hostname } from "node:os";
import { createWorkerApi } from "./api.ts";
import { AcpChooser } from "./chooser.ts";
import { AcpFactoryRunner } from "./factory-client.ts";
import { KanbanWorker } from "./worker.ts";

/**
 * The kanban worker (demo/KANBAN-PLAN.md): claims cards moved to In Progress on the demo's
 * Kanban board and runs each on the Software Factory, in the card's own folder.
 *
 *   node demo/kanban-worker/cli.ts [--max 3] [--id kanban-worker@host] [--quiet]
 *
 * KANBAN_API (default http://127.0.0.1:3010/api) is the backend; KANBAN_FACTORY_URL (default
 * ws://localhost:3009/message) the factory's hub. A card with no ADW gets one from the chooser:
 * the agent at KANBAN_CHOOSER_URL (default ws://localhost:3003/message, Claude Code), on
 * KANBAN_CHOOSER_MODEL if set (e.g. haiku). Keep the same --id across restarts: on start the
 * worker settles the cards an earlier run of it was holding.
 */

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

const apiBase = process.env.KANBAN_API ?? "http://127.0.0.1:3010/api";
const factoryUrl = process.env.KANBAN_FACTORY_URL ?? "ws://localhost:3009/message";
const chooserUrl = process.env.KANBAN_CHOOSER_URL ?? "ws://localhost:3003/message";
const chooserModel = process.env.KANBAN_CHOOSER_MODEL || undefined;
const workerId = arg("--id") ?? `kanban-worker@${hostname()}`;
const maxParallel = Number(arg("--max") ?? 3);
const quiet = process.argv.includes("--quiet");
const pollMs = 2000;

const log = (line: string) => {
  if (!quiet) console.error(`[kanban-worker] ${new Date().toISOString().slice(11, 19)} ${line}`);
};

/** The hub's GET /status, next to its WebSocket */
export function statusUrl(wsUrl: string): string {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "/status";
  return url.toString();
}

async function factoryReachable(): Promise<boolean> {
  try {
    const response = await fetch(statusUrl(factoryUrl), { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const worker = new KanbanWorker({
    api: createWorkerApi(apiBase, workerId),
    runner: new AcpFactoryRunner(factoryUrl, log),
    chooser: new AcpChooser({ wsUrl: chooserUrl, model: chooserModel, log }),
    maxParallel,
    factoryReachable,
    log,
  });

  log(
    `${workerId} on ${apiBase}, factory ${factoryUrl}, chooser ${chooserUrl}${chooserModel ? ` (${chooserModel})` : ""}, up to ${maxParallel} at once`,
  );
  try {
    await worker.recover();
  } catch (error) {
    log(`couldn't check held cards: ${error instanceof Error ? error.message : String(error)}`);
  }

  let backendDown = false;
  let ticking = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      await worker.tick();
      if (backendDown) log("the backend is back");
      backendDown = false;
    } catch (error) {
      if (!backendDown) {
        log(
          `backend unreachable at ${apiBase}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      backendDown = true;
    } finally {
      ticking = false;
    }
  }, pollMs);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) process.exit(1);
    closing = true;
    clearInterval(timer);
    const running = worker.running.length;
    log(`${signal}: ${running ? `cancelling ${running} running card(s)` : "stopping"}`);
    await worker.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

if (import.meta.main) void main();
