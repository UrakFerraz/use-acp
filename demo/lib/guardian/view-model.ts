import type {
  FlagReason,
  GuardianConnection,
  GuardianEvent,
  GuardianOverview,
  GuardianProcess,
  GuardOrigin,
} from "../../../backend/src/guardian/contract.ts";
import { AGENT_CONFIGS, type AgentConfig, hubPortOf } from "../agents.ts";

/**
 * What the Process Guardian page shows, worked out from /api/guardian: the hubs by name, the
 * processes grouped by whose they are, and the counts and words the screen uses. No React here.
 */

export const ORIGIN_NAMES: Record<GuardOrigin, string> = {
  "software-factory": "Software Factory",
  "agents-teams": "Agents Teams",
};

export const REASON_TEXT: Record<FlagReason, { label: string; description: string }> = {
  stuck: {
    label: "Stuck",
    description: "Old, holding at least the memory limit, and using no CPU since the last scan",
  },
  hog: { label: "Memory hog", description: "Holding twice the memory limit, busy or not" },
  orphan: {
    label: "Orphan",
    description: "Its agent is gone, and it's still running",
  },
  group: {
    label: "Group",
    description: "Together, the watched processes hold more than half of this machine's memory",
  },
};

/**
 * The agent a hub runs, by the hub's own port (demo/lib/agents.ts). Not the port in the URL the
 * browser connects to: deployed, every hub is behind the page's origin at /acp/<id>.
 */
export function hubName(port: number, agents: AgentConfig[] = AGENT_CONFIGS): string {
  const agent = agents.find((a) => hubPortOf(a) === port);
  return agent ? agent.name : `Hub :${port}`;
}

/** One process, with the hub it's under: the hub is who ends it */
export interface ProcessRow {
  /** Unique across hubs */
  id: string;
  port: number;
  hub: string;
  process: GuardianProcess;
  /** The guarded connection it was started under, while it's still open */
  connection: GuardianConnection | null;
}

export interface OwnerGroup {
  id: string;
  origin: GuardOrigin;
  label: string;
  hub: string;
  port: number;
  connection: GuardianConnection | null;
  rows: ProcessRow[];
}

export function processRows(overview: GuardianOverview | null): ProcessRow[] {
  if (!overview) return [];
  return overview.hubs.flatMap((hub) => {
    if (!hub.online) return [];
    const name = hubName(hub.port);
    return hub.report.processes.map((process) => ({
      id: `${hub.port}/${process.key}`,
      port: hub.port,
      hub: name,
      process,
      connection: hub.report.guarded.find((g) => g.connection === process.owner.connection) ?? null,
    }));
  });
}

/**
 * Rows grouped by the agent connection that started them, flagged groups first, and in each
 * group the flagged rows first, the most memory first.
 */
export function groupByOwner(rows: ProcessRow[]): OwnerGroup[] {
  const groups = new Map<string, OwnerGroup>();
  for (const row of rows) {
    const id = `${row.port}/${row.process.owner.connection}`;
    let group = groups.get(id);
    if (!group) {
      group = {
        id,
        origin: row.process.owner.origin,
        label: row.process.owner.label,
        hub: row.hub,
        port: row.port,
        connection: row.connection,
        rows: [],
      };
      groups.set(id, group);
    }
    group.rows.push(row);
  }
  const flagged = (row: ProcessRow) => row.process.reasons.length > 0;
  for (const group of groups.values()) {
    group.rows.sort(
      (a, b) =>
        Number(flagged(b)) - Number(flagged(a)) ||
        (b.process.memoryBytes ?? 0) - (a.process.memoryBytes ?? 0),
    );
  }
  return [...groups.values()].sort(
    (a, b) => Number(b.rows.some(flagged)) - Number(a.rows.some(flagged)),
  );
}

export function flaggedRows(overview: GuardianOverview | null): ProcessRow[] {
  return processRows(overview).filter((row) => row.process.reasons.length > 0);
}

/** Every guarded connection across hubs, with its hub */
export function guardedConnections(
  overview: GuardianOverview | null,
): Array<GuardianConnection & { port: number; hub: string }> {
  if (!overview) return [];
  return overview.hubs.flatMap((hub) =>
    hub.online
      ? hub.report.guarded.map((g) => ({ ...g, port: hub.port, hub: hubName(hub.port) }))
      : [],
  );
}

/** Every hub's recent events, newest first */
export function recentEvents(
  overview: GuardianOverview | null,
  limit = 15,
): Array<GuardianEvent & { id: string; hub: string }> {
  if (!overview) return [];
  return overview.hubs
    .flatMap((hub) =>
      hub.online
        ? hub.report.events.map((event, index) => ({
            ...event,
            id: `${hub.port}/${event.at}/${event.kind}/${event.key ?? event.owner.connection}/${index}`,
            hub: hubName(hub.port),
          }))
        : [],
    )
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}

/** Flagged rows not in `seen`, which then holds every flagged row now: what to tell the user about */
export function newlyFlagged(seen: Set<string>, overview: GuardianOverview | null): ProcessRow[] {
  const flagged = flaggedRows(overview);
  const fresh = flagged.filter((row) => !seen.has(row.id));
  seen.clear();
  for (const row of flagged) seen.add(row.id);
  return fresh;
}

/** The most recent scan of any hub */
export function lastScan(overview: GuardianOverview | null): number | null {
  if (!overview) return null;
  const times = overview.hubs.flatMap((hub) =>
    hub.online && hub.report.scannedAt !== null ? [hub.report.scannedAt] : [],
  );
  return times.length > 0 ? Math.max(...times) : null;
}

// ---------------------------------------------------------------------------------------------
// Numbers in words
// ---------------------------------------------------------------------------------------------

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.max(0, Math.round(ms / 1000))} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

export function formatCpu(percent: number | null): string {
  return percent === null ? "—" : `${percent.toFixed(percent < 10 ? 1 : 0)}%`;
}

/** Bytes as the settings field shows them: GB, to a tenth */
export function bytesToGb(bytes: number): number {
  return Math.round((bytes / GB) * 10) / 10;
}

export function gbToBytes(gb: number): number {
  return Math.round(gb * GB);
}
