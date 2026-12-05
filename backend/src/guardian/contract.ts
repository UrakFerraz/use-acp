import { z } from "zod";

/**
 * The process guardian's wire types (see demo/PROCESS-GUARDIAN-PLAN.md): what each hub's
 * `/guardian` answers (demo/hub/guardian/guardian.ts), and what `/api/guardian` takes and gives.
 * Zero node-runtime imports, so the demo page can use it too. The backend can't import the hub's
 * own types; demo/hub/guardian/contract.test.ts checks the two still agree.
 */

export const GUARD_ORIGINS = ["software-factory", "agents-teams"] as const;
export type GuardOrigin = (typeof GUARD_ORIGINS)[number];

export const FLAG_REASONS = ["stuck", "hog", "orphan", "group"] as const;
export type FlagReason = (typeof FLAG_REASONS)[number];

export interface GuardianSettings {
  enabled: boolean;
  memoryLimitBytes: number;
  minAgeMs: number;
  autoKill: boolean;
}

/** What a hub starts with, and what the backend sends once someone changes any of them */
export const DEFAULT_GUARDIAN_SETTINGS: GuardianSettings = {
  enabled: true,
  memoryLimitBytes: 2 * 1024 ** 3,
  minAgeMs: 5 * 60_000,
  autoKill: false,
};

// ---------------------------------------------------------------------------------------------
// What a hub reports (GET /guardian on each hub)
// ---------------------------------------------------------------------------------------------

export interface GuardianOwner {
  origin: GuardOrigin;
  label: string;
  connection: string;
}

export interface GuardianConnection {
  connection: string;
  origin: GuardOrigin;
  label: string;
  pid: number | null;
  startedAt: number;
  sessionId: string | null;
  turnActive: boolean;
}

export interface GuardianProcess {
  key: string;
  pid: number;
  ppid: number;
  startTicks: number;
  comm: string;
  command: string;
  owner: GuardianOwner;
  ageMs: number;
  cpuPercent: number | null;
  memoryBytes: number | null;
  orphan: boolean;
  reasons: FlagReason[];
  ending: boolean;
}

export interface GuardianEvent {
  at: number;
  kind: "flagged" | "killed" | "auto-killed" | "interrupted";
  owner: GuardianOwner;
  pid: number | null;
  key: string | null;
  command: string | null;
  reasons: FlagReason[];
}

export interface HubGuardianReport {
  supported: boolean;
  settings: GuardianSettings;
  scannedAt: number | null;
  scanMs: number | null;
  intervalMs: number;
  guarded: GuardianConnection[];
  processes: GuardianProcess[];
  flagged: GuardianProcess[];
  events: GuardianEvent[];
}

export type GuardianKillResult =
  | { ok: true; pids: number[] }
  | { ok: false; reason: "not-watched" | "gone" };

export type GuardianInterruptResult =
  | { ok: true; sessionId: string }
  | { ok: false; reason: "unknown-connection" | "no-turn" };

// ---------------------------------------------------------------------------------------------
// /api/guardian
// ---------------------------------------------------------------------------------------------

/** One hub, by the port it listens on; the page names it from demo/lib/agents.ts */
export type GuardianHub =
  | { port: number; online: true; report: HubGuardianReport }
  | { port: number; online: false; error: string };

export interface GuardianOverview {
  /** What every hub is (or is being) set to */
  settings: GuardianSettings;
  /** False until someone saves settings: the hubs then keep their own (GUARDIAN_* at startup) */
  saved: boolean;
  hubs: GuardianHub[];
}

export const settingsPatchSchema = z.strictObject({
  enabled: z.boolean().optional(),
  memoryLimitBytes: z.number().int().min(0).optional(),
  minAgeMs: z.number().int().min(0).optional(),
  autoKill: z.boolean().optional(),
});

export const killSchema = z.strictObject({
  port: z.number().int(),
  pid: z.number().int().positive(),
  startTicks: z.number().int().min(0),
});

export const interruptSchema = z.strictObject({
  port: z.number().int(),
  connection: z.string().min(1).max(200),
});
