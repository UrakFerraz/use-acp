/** Command-line parsing for the hub, kept apart from cli.ts so it can be tested without a server. */

import { GUARD_ORIGINS, type GuardOrigin, isGuardOrigin } from "./guardian/classify.ts";
import type { GuardTag } from "./hub-core.ts";

export interface HubArgs {
  port: number;
  host: string | undefined;
  idleTtlMs: number | undefined;
  quiet: boolean;
  /** Guard every connection as coming from this origin (the factory's and teams' own hubs) */
  guard: GuardOrigin | undefined;
  /** The agent to run: program, then its arguments */
  command: string[];
}

export const USAGE = `usage: node demo/hub/cli.ts --port <n> [--host <addr>] [--idle-ttl <24h|30m|90s|ms>] [--guard <${GUARD_ORIGINS.join("|")}>] [--quiet] -- <agent command...>`;

const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "24h", "30m", "90s", "500ms", or a bare number of milliseconds. */
export function parseDuration(text: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/.exec(text.trim());
  if (!match) throw new Error(`not a duration: "${text}" (try 24h, 30m, 90s)`);
  return Math.round(Number(match[1]) * (UNITS[match[2] ?? "ms"] as number));
}

export function parseArgs(argv: string[]): HubArgs {
  const separator = argv.indexOf("--");
  if (separator === -1 || separator === argv.length - 1) {
    throw new Error(`missing the agent command after "--"\n${USAGE}`);
  }
  const flags = argv.slice(0, separator);
  const command = argv.slice(separator + 1);

  const args: HubArgs = {
    port: 0,
    host: undefined,
    idleTtlMs: undefined,
    quiet: false,
    guard: undefined,
    command,
  };
  let port: number | undefined;
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i] as string;
    const value = () => {
      const next = flags[++i];
      if (next === undefined) throw new Error(`${flag} needs a value\n${USAGE}`);
      return next;
    };
    if (flag === "--port") port = Number(value());
    else if (flag === "--host") args.host = value();
    else if (flag === "--idle-ttl") args.idleTtlMs = parseDuration(value());
    else if (flag === "--quiet") args.quiet = true;
    else if (flag === "--guard") {
      const origin = value();
      if (!isGuardOrigin(origin)) {
        throw new Error(`--guard must be one of ${GUARD_ORIGINS.join(", ")}\n${USAGE}`);
      }
      args.guard = origin;
    } else throw new Error(`unknown option ${flag}\n${USAGE}`);
  }
  if (port === undefined || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`--port must be an integer between 0 and 65535\n${USAGE}`);
  }
  args.port = port;
  return args;
}

/** A page names itself in the `Sec-WebSocket-Protocol` header as `acp.client.<id>`. */
export const CLIENT_PROTOCOL_PREFIX = "acp.client.";

export function clientIdFromProtocol(protocol: string | undefined): string | null {
  if (!protocol?.startsWith(CLIENT_PROTOCOL_PREFIX)) return null;
  const id = protocol.slice(CLIENT_PROTOCOL_PREFIX.length);
  return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : null;
}

/**
 * Where a connection says it comes from, read from its URL: `/message?guard=agents-teams&label=geo`.
 * Null for any other origin, so a typo leaves the connection unguarded rather than guessing.
 */
export function guardFromUrl(url: string | undefined): GuardTag | null {
  if (!url) return null;
  const params = new URL(url, "http://hub").searchParams;
  const origin = params.get("guard");
  if (!isGuardOrigin(origin)) return null;
  const label = params.get("label");
  return { origin, label: label && /^[\w .:/@-]{1,64}$/.test(label) ? label : null };
}
