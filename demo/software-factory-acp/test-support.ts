/**
 * Test doubles shared by the engine and ADW tests: a tracer that records instead of POSTing,
 * members that reply from a script, a config pointing at the real prompts, and a temp git repo.
 * Not a test file itself (no `.test.ts`), so vitest only runs it through its importers.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADWS, type AdwId, type AdwSpec } from "./adw-catalog.ts";
import { loadConfig, type SssfConfig } from "./config.ts";
import type { DevServers } from "./dev-servers.ts";
import type { FaultPlan } from "./faults.ts";
import { NodeGit } from "./git.ts";
import type { MemberLike, MemberLikeReply } from "./member-pool.ts";
import { MemberPool } from "./member-pool.ts";
import type { FactoryObservability, FactorySend } from "./observability.ts";
import { type Phase, Run } from "./runner.ts";
import type { FactoryTracer } from "./tracer.ts";

export interface RecordedEvent {
  type: string;
  phase_id?: string | null;
  name?: string | null;
  payload?: Record<string, unknown>;
  tokens?: number | null;
  started_at?: string;
  ended_at?: string | null;
}

/** A FactoryTracer that keeps every call, and each upsert key's merged state. */
export function recordingTracer() {
  const events: RecordedEvent[] = [];
  const envelopes: Array<Record<string, unknown>> = [];
  const gates: Array<Record<string, unknown>> = [];
  const prompts: Array<Record<string, unknown>> = [];
  const phases = new Map<string, Record<string, unknown>>();
  const agents = new Map<string, Record<string, unknown>>();
  let run: Record<string, unknown> = {};
  const merge = (a: Record<string, unknown> | undefined, b: object) => {
    const out = { ...(a ?? {}) };
    for (const [k, v] of Object.entries(b)) if (v !== undefined) out[k] = v;
    return out;
  };
  let id = 0;
  const tracer: FactoryTracer = {
    run: (row) => {
      run = merge(run, row);
    },
    phase: (row) => {
      phases.set(row.phase_id, merge(phases.get(row.phase_id), row));
    },
    agentSession: (row) => {
      agents.set(row.agent, merge(agents.get(row.agent), row));
    },
    prompt: (row) => {
      prompts.push({ ...row });
    },
    event: (row) => {
      events.push({ ...row });
      return `evt_${++id}`;
    },
    envelope: (row) => {
      envelopes.push({ ...row });
    },
    gate: (row) => {
      gates.push({ ...row });
    },
    flush: async () => {},
    close: async () => {},
  };
  return {
    tracer,
    events,
    envelopes,
    gates,
    prompts,
    phases,
    agents,
    get run() {
      return run;
    },
    /** Phase names in the order they started */
    phaseNames: () => events.filter((e) => e.type === "phase_start").map((e) => String(e.name)),
  };
}

/** A FactoryObservability that keeps every send instead of posting rows. */
export function recordingObservability() {
  const sends: FactorySend[] = [];
  const observability: FactoryObservability = {
    agentSend: (send) => {
      sends.push({ ...send, member: { ...send.member } });
    },
    close: async () => {},
  };
  return { observability, sends };
}

export type Reply = string | MemberLikeReply | ((task: string) => string | MemberLikeReply);

export function reply(text: string, extra: Partial<MemberLikeReply> = {}): MemberLikeReply {
  return { text, toolCalls: [], stopReason: "end_turn", durationMs: 1, ...extra };
}

/** The envelope wrapped the way an agent actually answers: prose, then a fenced JSON block. */
export function envelopeText(obj: Record<string, unknown>): string {
  return `Done.\n\`\`\`json\n${JSON.stringify(obj)}\n\`\`\`\n`;
}

/** A member whose replies come from a queue; the last reply repeats once the queue runs out. */
export function scriptedMember(
  name: string,
  replies: Reply[],
  extra: Partial<Pick<MemberLike, "lastContext" | "lastCost">> = {},
): MemberLike & { asked: string[] } {
  const asked: string[] = [];
  let i = 0;
  return {
    id: name,
    started: true,
    sessionId: `session-${name}`,
    ...extra,
    asked,
    ask: async (task: string) => {
      asked.push(task);
      const next =
        replies[Math.min(i++, replies.length - 1)] ?? envelopeText({ status: "success" });
      const value = typeof next === "function" ? next(task) : next;
      return typeof value === "string" ? reply(value) : value;
    },
    cancel: async () => {},
    close: () => {},
  };
}

export const TEST_CONFIG: SssfConfig = loadConfig("claude");

export async function initRepo(dir: string): Promise<NodeGit> {
  const git = new NodeGit(dir);
  await git.run(["init", "-q", "-b", "main"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "user.name", "Test"]);
  writeFileSync(join(dir, ".gitignore"), ".factory/\n");
  writeFileSync(join(dir, "tracked.ts"), "export const a = 1;\n");
  await git.run(["add", "--", ".gitignore", "tracked.ts"]);
  await git.run(["commit", "-q", "-m", "base"]);
  return git;
}

export function adwSpec(id: AdwId): AdwSpec {
  const spec = ADWS.find((a) => a.id === id);
  if (!spec) throw new Error(`no ADW ${id}`);
  return spec;
}

/** A Run over scripted members, in `dir`, recording its trace. */
export function makeRun(opts: {
  dir: string;
  git: NodeGit;
  members: Record<string, MemberLike>;
  adw?: AdwId;
  config?: SssfConfig;
  signal?: AbortSignal;
  onActivity?: (phase: Phase, line: string) => void;
  observability?: FactoryObservability;
  acpSessionId?: string;
  faults?: FaultPlan;
  attachments?: string[];
}) {
  const recorder = recordingTracer();
  const cfg = opts.config ?? TEST_CONFIG;
  const pool = new MemberPool(cfg.agents, opts.dir, {
    factory: (agent) => {
      const member = opts.members[agent.name];
      if (!member) throw new Error(`test has no scripted member for ${agent.name}`);
      return member;
    },
  });
  const run = new Run({
    adwId: "abc12345",
    adw: adwSpec(opts.adw ?? "build"),
    cfg,
    workspace: opts.dir,
    git: opts.git,
    members: pool,
    tracer: recorder.tracer,
    observability: opts.observability,
    acpSessionId: opts.acpSessionId,
    sessionDir: join(opts.dir, cfg.defaults.data_dir, "sessions", "abc12345"),
    engineer: "tester",
    signal: opts.signal,
    faults: opts.faults,
    attachments: opts.attachments,
    onActivity: opts.onActivity,
  });
  run.start();
  return { run, recorder };
}

/**
 * Dev servers for the design-system ADWs' tests: the site and Strapi answer unless told not to,
 * and `settle()` returns the scripted generated files, one list per call (the last repeats).
 */
export function fakeSite(
  opts: {
    nextUp?: boolean;
    nextSlow?: boolean;
    strapiUp?: boolean;
    settles?: string[][];
    /** strapiServes() answers, one per call (the last repeats); default true */
    serves?: boolean[];
    /** Strapi's health check answers until the first strapiServes() call, then not at all */
    strapiGoesDown?: boolean;
    /** status(): the status per URL; any other URL answers 200 */
    statuses?: Record<string, number>;
  } = {},
) {
  let settled = 0;
  let served = 0;
  const calls: string[] = [];
  const site: DevServers = {
    next: "http://site.test",
    strapi: "http://cms.test",
    reachable: async (url) => {
      calls.push(url);
      if (url.startsWith("http://site.test")) return opts.nextUp !== false;
      return opts.strapiUp !== false && !(opts.strapiGoesDown && served > 0);
    },
    status: async (url) => {
      calls.push(`status ${url}`);
      return opts.statuses?.[url] ?? 200;
    },
    waitFor: async (url) => {
      calls.push(url);
      if (!url.startsWith("http://site.test")) return opts.strapiUp !== false ? "answers" : "down";
      if (opts.nextSlow) return "slow";
      return opts.nextUp !== false ? "answers" : "down";
    },
    settle: async () => {
      const list = opts.settles ?? [[]];
      return list[Math.min(settled++, list.length - 1)] ?? [];
    },
    strapiServes: async (apiPath) => {
      calls.push(`serves ${apiPath}`);
      const list = opts.serves ?? [true];
      return list[Math.min(served++, list.length - 1)] ?? true;
    },
  };
  return { site, calls };
}

/** The design guide a launchpad-like test workspace ships (the design-system roster's `design.guide`). */
export const TEST_DESIGN_GUIDE = {
  path: "DESIGN/DESIGN.md",
  text: "---\nlanding:\n  opens_with: hero\n  closes_with: cta-band\n  min_sections: 3\ncarousel: swiper-carousel\nreference_routes: [/exemplo]\n---\n# Test design guide\n\nEditorial, quiet, tokens only.\n",
};
