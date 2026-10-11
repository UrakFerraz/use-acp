import type { Usage } from "@agentclientprotocol/sdk";
import type { ObservabilityRecord } from "../../src/observability.js";
import { MEMBERS, type MemberSpec } from "../teams-acp/teams.ts";
import { USAGE_META_KEY } from "../teams-acp/turn-usage.ts";
import { AGENT_CONFIGS } from "./agents.js";
import { parseModelId } from "./model-effort.js";
import { extraModels, usageDetail } from "./observability-meta.ts";

export type ContextKind = "session" | "teammate" | "factory_agent" | "subagent";

/**
 * One row of `observability_events` (backend/migrations/001 and 004), in the shape the backend's
 * POST /api/observability/events accepts. Column names are the database's, so a row goes in
 * without renaming.
 */
export interface ObservabilityEventRow {
  id: string;
  kind: "turn" | "context" | "agent_turn";
  occurred_at: string;
  parent_id: string | null;
  agent_id: string;
  agent_name: string | null;
  model: string | null;
  session_id: string;
  connection_url: string | null;
  /** The context window this row belongs to: the root session's own, or a child's */
  context_id: string;
  context_parent_id: string | null;
  context_kind: ContextKind;
  context_label: string | null;
  /** Who orchestrates: direct, teams, software-factory or custom */
  harness: string;
  /** Left null by the tab: the backend derives it from the model and agent */
  vendor: string | null;
  effort: string | null;
  /** This row's tokens and cost are already inside its parent's figures */
  included_in_parent: boolean;
  input_tokens: number | null;
  output_tokens: number | null;
  thought_tokens: number | null;
  cached_read_tokens: number | null;
  cached_write_tokens: number | null;
  total_tokens: number | null;
  /**
   * What the token counts cover: the turn, only its last model call, or the context's running
   * total. Left out, the backend goes by the agent (see backend/migrations/012).
   */
  usage_scope?: "turn" | "last_call" | "session_cumulative" | null;
  /** Where the counts came from: the agent's prompt response (`acp`) or its own log */
  usage_source?: string | null;
  /** Whether thought tokens are already inside output tokens */
  thought_in_output?: boolean | null;
  /** The model that answered, where `model` is the one picked */
  model_exact?: string | null;
  /** Model calls the turn took */
  model_calls?: number | null;
  context_used: number | null;
  context_size: number | null;
  cost_amount: number | null;
  cost_currency: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_ms: number | null;
  first_chunk_ms: number | null;
  /** Time to the first output of any kind, thinking included */
  first_output_ms?: number | null;
  /** How long the turn waited on its owner's answers, and how many it asked for */
  permission_wait_ms?: number | null;
  permission_requests?: number | null;
  tool_calls: number | null;
  stop_reason: string | null;
  error: string | null;
  interrupted: boolean | null;
  attributes: Record<string, unknown>;
}

export interface AgentRef {
  id: string;
  name: string;
}

/** Which demo agent a connection URL belongs to. `custom` has no fixed URL, so it is passed in. */
export function agentForUrl(url: string, customWsUrl?: string): AgentRef | null {
  const agent = AGENT_CONFIGS.find((a) => (a.id === "custom" ? customWsUrl : a.wsUrl) === url);
  return agent ? { id: agent.id, name: agent.name } : null;
}

const UNKNOWN_AGENT: AgentRef = { id: "unknown", name: "Unknown agent" };

const HARNESS_AGENTS = new Set(["teams", "software-factory", "custom"]);

/** The orchestrator behind an agent id, the same rule as the backend's `harnessOf`. */
export function harnessOf(agentId: string): string {
  return HARNESS_AGENTS.has(agentId) ? agentId : "direct";
}

/**
 * The model without an effort folded into its id ("gemini-3.1-pro-high"), and that effort, unless
 * the agent reported an effort of its own.
 */
export function modelAndEffort(
  model: string | null,
  effort: string | null,
): { model: string | null; effort: string | null } {
  if (effort !== null || model === null) return { model, effort };
  const { base, level } = parseModelId(model);
  return { model: base, effort: level ?? null };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** A number worth storing: finite and non-negative, else null. `_meta` is not validated upstream. */
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

const EMPTY_ROW = {
  parent_id: null,
  agent_name: null,
  model: null,
  connection_url: null,
  input_tokens: null,
  output_tokens: null,
  thought_tokens: null,
  cached_read_tokens: null,
  cached_write_tokens: null,
  total_tokens: null,
  context_used: null,
  context_size: null,
  cost_amount: null,
  cost_currency: null,
  started_at: null,
  ended_at: null,
  duration_ms: null,
  first_chunk_ms: null,
  tool_calls: null,
  stop_reason: null,
  error: null,
  interrupted: null,
  context_parent_id: null,
  context_label: null,
  vendor: null,
  effort: null,
  included_in_parent: false,
} as const;

function tokenColumns(usage: Usage | null) {
  if (!usage) return {};
  return {
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    thought_tokens: usage.thoughtTokens ?? null,
    cached_read_tokens: usage.cachedReadTokens ?? null,
    cached_write_tokens: usage.cachedWriteTokens ?? null,
    total_tokens: usage.totalTokens,
  };
}

/**
 * The `context` row that saves a report of what a session's window holds (Claude Code's
 * `/context`) beside a reading of the window, so a tab that cannot ask the agent can still show
 * the last one. The reading is the session's latest when the tab has one, since a snapshot that
 * said nothing would hide it; else the report's own totals.
 */
export function contextReportRow(
  session: {
    sessionId: string;
    connectionUrl: string | null;
    model: string | null;
    effort: string | null;
    usage: { used: number; size: number } | null;
  },
  agent: AgentRef | null,
  report: { usedTokens: number; maxTokens: number },
  at: number = Date.now(),
): ObservabilityEventRow {
  const who = agent ?? UNKNOWN_AGENT;
  return {
    ...EMPTY_ROW,
    id: crypto.randomUUID(),
    kind: "context",
    occurred_at: iso(at),
    agent_id: who.id,
    agent_name: who.name,
    ...modelAndEffort(session.model, session.effort),
    session_id: session.sessionId,
    connection_url: session.connectionUrl,
    context_id: session.sessionId,
    context_kind: "session",
    harness: harnessOf(who.id),
    context_used: session.usage?.used ?? report.usedTokens,
    context_size: session.usage?.size ?? report.maxTokens,
    attributes: { contextReport: report },
  };
}

/**
 * Turns one library record into the rows to store: one for a context snapshot, and for a turn
 * one row plus, for an Agents Teams turn, one `agent_turn` row per member that reported spend
 * (and a `context` row when the member reported its window).
 *
 * The team turn's own tokens already include its members', so member rows are marked
 * `included_in_parent`: the backend credits them to their own model and takes them out of the
 * turn's residual, never adding them on top.
 */
export function toObservabilityEvents(
  record: ObservabilityRecord,
  agent: AgentRef | null,
  members: MemberSpec[] = MEMBERS,
): ObservabilityEventRow[] {
  const who = agent ?? UNKNOWN_AGENT;
  const base = {
    ...EMPTY_ROW,
    id: record.id,
    occurred_at: iso(record.occurredAt),
    agent_id: who.id,
    agent_name: who.name,
    ...modelAndEffort(record.model, record.effort),
    session_id: record.sessionId,
    connection_url: record.connectionUrl,
    context_id: record.sessionId,
    context_kind: "session" as const,
    harness: harnessOf(who.id),
  };

  if (record.kind === "context") {
    const attributes: Record<string, unknown> = {};
    if (record.agentInfo) attributes.agentInfo = record.agentInfo;
    if (record.turnId) attributes.turnId = record.turnId;
    return [
      {
        ...base,
        kind: "context",
        context_used: record.usage.used,
        context_size: record.usage.size,
        cost_amount: record.usage.cost?.amount ?? null,
        cost_currency: record.usage.cost?.currency ?? null,
        attributes,
      },
    ];
  }

  const { timing } = record;
  // The team breakdown is expanded into rows below, so it is left out of the turn's own meta
  const { [USAGE_META_KEY]: breakdown, ...restMeta } = record.meta ?? {};
  const supervisor = isRecord(breakdown) ? breakdown.supervisor : undefined;

  const attributes: Record<string, unknown> = {};
  if (record.agentInfo) attributes.agentInfo = record.agentInfo;
  if (Object.keys(restMeta).length > 0) attributes.meta = restMeta;
  if (isRecord(supervisor)) attributes.supervisor = supervisor;

  const detail = usageDetail(record.meta);
  const turn: ObservabilityEventRow = {
    ...base,
    kind: "turn",
    ...tokenColumns(record.usage),
    // Left out unless the agent says: the backend goes by the agent (backend/migrations/012)
    ...(detail.usage_scope ? { usage_scope: detail.usage_scope } : {}),
    usage_source: record.usage ? "acp" : null,
    model_exact: detail.model_exact ?? null,
    model_calls: detail.model_calls ?? null,
    started_at: iso(timing.startedAt),
    ended_at: timing.endedAt === undefined ? null : iso(timing.endedAt),
    duration_ms: timing.durationMs === undefined ? null : Math.round(timing.durationMs),
    first_chunk_ms: timing.firstChunkMs === undefined ? null : Math.round(timing.firstChunkMs),
    tool_calls: timing.toolCalls,
    stop_reason: timing.stopReason ?? null,
    error: timing.error ?? null,
    interrupted: timing.interrupted ?? false,
    attributes,
  };

  const rows = [turn];
  // Models that spent tokens beside the one the turn's usage is for: counted on top of it
  for (const { model, usage } of extraModels(record.meta)) {
    rows.push({
      ...base,
      id: `${record.id}:${model}`,
      kind: "agent_turn",
      parent_id: record.id,
      model,
      model_exact: model,
      effort: null,
      context_id: `${record.sessionId}:${model}`,
      context_parent_id: record.sessionId,
      context_kind: "subagent",
      context_label: model,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      thought_tokens: usage.thoughtTokens,
      cached_read_tokens: usage.cachedReadTokens,
      cached_write_tokens: usage.cachedWriteTokens,
      total_tokens: usage.totalTokens,
      usage_scope: "turn",
      usage_source: "acp",
      attributes: {},
    });
  }
  const spend = isRecord(breakdown) && isRecord(breakdown.members) ? breakdown.members : {};
  for (const [memberId, tally] of Object.entries(spend)) {
    if (!isRecord(tally)) continue;
    rows.push(...memberRows(record, turn, memberId, tally, members));
  }
  return rows;
}

/**
 * One member's rows for a team turn. A v2 breakdown also carries the member's ACP session id,
 * the model and effort it actually ran on, its window and its session's running cost; a v1
 * breakdown (tokens only) falls back to the team's spec and a context id made up of the session
 * and member ids, the same one migration 004 gave stored teammate rows.
 */
function memberRows(
  record: ObservabilityRecord,
  turn: ObservabilityEventRow,
  memberId: string,
  tally: Record<string, unknown>,
  members: MemberSpec[],
): ObservabilityEventRow[] {
  const member = members.find((m) => m.id === memberId);
  const wsUrl = text(tally.wsUrl) ?? member?.wsUrl ?? null;
  const memberAgent = (wsUrl ? agentForUrl(wsUrl) : null) ?? UNKNOWN_AGENT;
  const name = member?.name ?? memberId;
  const scope = {
    ...EMPTY_ROW,
    occurred_at: turn.occurred_at,
    agent_id: memberAgent.id,
    agent_name: memberAgent.name,
    ...modelAndEffort(
      text(tally.model) ?? member?.model ?? null,
      text(tally.effort) ?? member?.effort ?? null,
    ),
    session_id: record.sessionId,
    connection_url: wsUrl,
    context_id: text(tally.sessionId) ?? `${record.sessionId}:${memberId}`,
    context_parent_id: record.sessionId,
    context_kind: "teammate" as const,
    context_label: name,
    harness: "teams",
    included_in_parent: true,
    attributes: { role: memberId, memberName: name },
  };

  const rows: ObservabilityEventRow[] = [
    {
      ...scope,
      id: `${record.id}:${memberId}`,
      kind: "agent_turn",
      parent_id: record.id,
      input_tokens: count(tally.inputTokens),
      output_tokens: count(tally.outputTokens),
      thought_tokens: count(tally.thoughtTokens),
      cached_read_tokens: count(tally.cachedReadTokens),
      cached_write_tokens: count(tally.cachedWriteTokens),
      total_tokens: count(tally.totalTokens),
    },
  ];

  const context = isRecord(tally.context) ? tally.context : null;
  const used = count(context?.used);
  const size = count(context?.size);
  if (used !== null && size !== null) {
    const cost = isRecord(tally.cost) ? tally.cost : null;
    const amount = count(cost?.amount);
    const currency = text(cost?.currency);
    rows.push({
      ...scope,
      id: `${record.id}:${memberId}:ctx`,
      kind: "context",
      context_used: used,
      context_size: size,
      cost_amount: amount !== null && currency !== null ? amount : null,
      cost_currency: amount !== null && currency !== null ? currency : null,
      attributes: { ...scope.attributes, turnId: `${record.id}:${memberId}` },
    });
  }
  return rows;
}
