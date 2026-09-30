import type { Usage } from "@agentclientprotocol/sdk";

/**
 * Token accounting for one team turn.
 *
 * A turn spends tokens in two places: the supervisor's own LangChain model calls, and each
 * teammate's ACP session. They arrive in different shapes — LangChain's `usage_metadata`
 * (snake_case, nested details) and ACP's `Usage` (camelCase, flat) — so both are normalised
 * here and summed, and the total goes back out as an ACP `Usage`.
 *
 * Nothing here reports a context window. The supervisor runs against an OpenAI-compatible
 * gateway that does not publish one, so a `usage_update` would need a `size` we would have to
 * invent. Tokens are reported; occupancy is not claimed.
 */
export interface TokenTally {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  totalTokens: number;
}

export const EMPTY_TALLY: TokenTally = {
  inputTokens: 0,
  outputTokens: 0,
  thoughtTokens: 0,
  cachedReadTokens: 0,
  cachedWriteTokens: 0,
  totalTokens: 0,
};

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

/**
 * Reads LangChain's `AIMessage.usage_metadata`: `input_tokens`, `output_tokens`,
 * `total_tokens`, with `input_token_details.cache_read`/`cache_creation` and
 * `output_token_details.reasoning`.
 */
export function tallyFromUsageMetadata(value: unknown): TokenTally | null {
  const meta = record(value);
  if (!meta) return null;
  const inputDetails = record(meta.input_token_details) ?? {};
  const outputDetails = record(meta.output_token_details) ?? {};

  const inputTokens = count(meta.input_tokens);
  const outputTokens = count(meta.output_tokens);
  const total = count(meta.total_tokens);
  if (inputTokens === 0 && outputTokens === 0 && total === 0) return null;

  return {
    inputTokens,
    outputTokens,
    thoughtTokens: count(outputDetails.reasoning),
    cachedReadTokens: count(inputDetails.cache_read),
    cachedWriteTokens: count(inputDetails.cache_creation),
    totalTokens: total || inputTokens + outputTokens,
  };
}

/**
 * Reads the `llmOutput.tokenUsage` an OpenAI-compatible model reports when it is not
 * streaming — the fallback for a gateway that returns no `usage_metadata`.
 */
export function tallyFromTokenUsage(value: unknown): TokenTally | null {
  const usage = record(value);
  if (!usage) return null;
  const inputTokens = count(usage.promptTokens);
  const outputTokens = count(usage.completionTokens);
  const total = count(usage.totalTokens);
  if (inputTokens === 0 && outputTokens === 0 && total === 0) return null;

  return {
    inputTokens,
    outputTokens,
    thoughtTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    totalTokens: total || inputTokens + outputTokens,
  };
}

/** Reads an ACP `Usage`, as a teammate reports it on its prompt response. */
export function tallyFromUsage(usage: Usage | null | undefined): TokenTally | null {
  if (!usage) return null;
  const inputTokens = count(usage.inputTokens);
  const outputTokens = count(usage.outputTokens);
  const total = count(usage.totalTokens);
  if (inputTokens === 0 && outputTokens === 0 && total === 0) return null;

  return {
    inputTokens,
    outputTokens,
    thoughtTokens: count(usage.thoughtTokens),
    cachedReadTokens: count(usage.cachedReadTokens),
    cachedWriteTokens: count(usage.cachedWriteTokens),
    totalTokens: total || inputTokens + outputTokens,
  };
}

export function addTally(a: TokenTally, b: TokenTally | null): TokenTally {
  if (!b) return a;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    thoughtTokens: a.thoughtTokens + b.thoughtTokens,
    cachedReadTokens: a.cachedReadTokens + b.cachedReadTokens,
    cachedWriteTokens: a.cachedWriteTokens + b.cachedWriteTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

export function toAcpUsage(tally: TokenTally): Usage {
  return {
    totalTokens: tally.totalTokens,
    inputTokens: tally.inputTokens,
    outputTokens: tally.outputTokens,
    thoughtTokens: tally.thoughtTokens,
    cachedReadTokens: tally.cachedReadTokens,
    cachedWriteTokens: tally.cachedWriteTokens,
  };
}

/**
 * What is known about the member beyond its tokens: its own ACP session (its context window), the
 * model and effort it ran on, the agent behind it, and what its agent last reported about the
 * window and the session's running cost.
 */
export interface MemberContext {
  sessionId?: string;
  wsUrl?: string;
  model?: string;
  effort?: string;
  context?: { used: number; size: number };
  cost?: { amount: number; currency: string };
}

export type MemberUsage = TokenTally & MemberContext;

/** Who spent what, for the `_meta` breakdown that rides with the turn's usage. */
export interface UsageBreakdown {
  supervisor: TokenTally;
  members: Record<string, MemberUsage>;
}

/** Collects a turn's spending as it happens. One per prompt. */
export class TurnUsage {
  #supervisor: TokenTally = EMPTY_TALLY;
  #members = new Map<string, MemberUsage>();

  addSupervisor(tally: TokenTally | null): void {
    this.#supervisor = addTally(this.#supervisor, tally);
  }

  /** Tokens add up across a member's tasks in the turn; what it reported last wins otherwise. */
  addMember(memberId: string, tally: TokenTally | null, about: MemberContext = {}): void {
    if (!tally) return;
    const previous = this.#members.get(memberId);
    const known = Object.fromEntries(Object.entries(about).filter(([, v]) => v !== undefined));
    this.#members.set(memberId, {
      ...previous,
      ...known,
      ...addTally(previous ?? EMPTY_TALLY, tally),
    });
  }

  get total(): TokenTally {
    let total = this.#supervisor;
    for (const tally of this.#members.values()) total = addTally(total, tally);
    return total;
  }

  get reported(): boolean {
    return this.total.totalTokens > 0;
  }

  get breakdown(): UsageBreakdown {
    return { supervisor: this.#supervisor, members: Object.fromEntries(this.#members) };
  }
}

/**
 * Digs a tally out of whatever LangChain hands `handleLLMEnd`. A chat model puts it on the
 * generation's message as `usage_metadata`; an OpenAI-compatible one falls back to
 * `llmOutput.tokenUsage`. Typed loosely on purpose: the callback receives an `LLMResult`
 * whose generations are only `Generation`, so the chat fields are not in the static type.
 */
export function tallyFromLLMResult(output: unknown): TokenTally | null {
  const result = record(output);
  if (!result) return null;

  const generations = Array.isArray(result.generations) ? result.generations.flat() : [];
  for (const generation of generations) {
    const message = record(record(generation)?.message);
    const tally = tallyFromUsageMetadata(message?.usage_metadata);
    if (tally) return tally;
  }
  return tallyFromTokenUsage(record(result.llmOutput)?.tokenUsage);
}

/** The `_meta` key a team turn's usage breakdown travels under. */
export const USAGE_META_KEY = "use-acp/usage";
