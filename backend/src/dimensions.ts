/**
 * The dimensions migration 004 backfills (harness, vendor, effort), derived the same way for new
 * rows at ingest. Keep these rule for rule in step with the SQL; dimensions.test.ts checks that
 * both agree on the same fixtures.
 */

/** `newio` is never derived: the Newio connector says so itself on every row it sends */
export type Harness = "direct" | "teams" | "software-factory" | "custom" | "newio";
export type Vendor = "anthropic" | "openai" | "google";

const HARNESS_AGENTS = new Set<string>(["teams", "software-factory", "custom"]);

export function harnessOf(agentId: string): Harness {
  return HARNESS_AGENTS.has(agentId) ? (agentId as Harness) : "direct";
}

const MODEL_VENDORS: Array<[Vendor, string[]]> = [
  ["anthropic", ["claude", "anthropic", "sonnet", "opus", "haiku"]],
  ["openai", ["gpt", "o1", "o3", "o4", "codex"]],
  ["google", ["gemini"]],
];

const AGENT_VENDORS: Record<string, Vendor> = {
  claude: "anthropic",
  codex: "openai",
  agy: "google",
};

/** By model id prefix first, then by the coding agent; null when neither says. */
export function vendorOf(model: string | null | undefined, agentId: string): Vendor | null {
  const id = model?.toLowerCase();
  if (id) {
    for (const [vendor, prefixes] of MODEL_VENDORS) {
      if (prefixes.some((prefix) => id.startsWith(prefix))) return vendor;
    }
  }
  return AGENT_VENDORS[agentId] ?? null;
}

/** What a row's token counts cover: see migration 012 */
export type UsageScope = "turn" | "last_call" | "session_cumulative";

// codex-acp and OpenCode put only the turn's last model call on the prompt response
const LAST_CALL_AGENTS = new Set<string>(["codex", "opencode"]);

/** What an agent's reported usage covers when its sender does not say. */
export function usageScopeOf(agentId: string): UsageScope {
  return LAST_CALL_AGENTS.has(agentId) ? "last_call" : "turn";
}

const THOUGHT_IN_OUTPUT: Record<string, boolean> = {
  claude: true,
  codex: true,
  agy: true,
  teams: true,
  opencode: false,
};

/** Whether an agent counts thinking inside its output tokens; null when that is not known. */
export function thoughtInOutputOf(agentId: string): boolean | null {
  return THOUGHT_IN_OUTPUT[agentId] ?? null;
}

/** Splits an effort folded into the model id ("gemini-3.1-pro-high"). */
export function splitEffort(model: string | null | undefined): {
  model: string | null;
  effort: string | null;
} {
  if (model == null) return { model: null, effort: null };
  const match = /^(.+)-(low|medium|high)$/.exec(model);
  return match
    ? { model: match[1] as string, effort: match[2] as string }
    : { model, effort: null };
}
