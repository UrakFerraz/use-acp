import type { Usage } from "@agentclientprotocol/sdk";
import type { ObservabilityRecord } from "../../src/observability.js";
import { MEMBERS, type MemberSpec } from "../teams-acp/teams.ts";
import { USAGE_META_KEY } from "../teams-acp/turn-usage.ts";
import { AGENT_CONFIGS } from "./agents.js";

/**
 * One row of `observability_events` (backend/migrations/001_observability_events.sql), in the
 * shape the backend's POST /api/observability/events accepts. Column names are the database's,
 * so a row goes in without renaming.
 */
export interface ObservabilityEventRow {
  id: string;
  kind: "turn" | "context" | "teammate";
  occurred_at: string;
  parent_id: string | null;
  agent_id: string;
  agent_name: string | null;
  model: string | null;
  session_id: string;
  connection_url: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  thought_tokens: number | null;
  cached_read_tokens: number | null;
  cached_write_tokens: number | null;
  total_tokens: number | null;
  context_used: number | null;
  context_size: number | null;
  cost_amount: number | null;
  cost_currency: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_ms: number | null;
  first_chunk_ms: number | null;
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

const iso = (ms: number) => new Date(ms).toISOString();

/** A number worth storing: finite and non-negative, else null. `_meta` is not validated upstream. */
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
 * Turns one library record into the rows to store: one for a context snapshot, and for a turn
 * one row plus one `teammate` row per Agents Teams member that reported spend.
 *
 * The team turn's own tokens already include its teammates', which is why the backend totals
 * only `turn` rows and treats `teammate` rows as the breakdown.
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
    model: record.model,
    session_id: record.sessionId,
    connection_url: record.connectionUrl,
  };

  if (record.kind === "context") {
    return [
      {
        ...base,
        kind: "context",
        context_used: record.usage.used,
        context_size: record.usage.size,
        cost_amount: record.usage.cost?.amount ?? null,
        cost_currency: record.usage.cost?.currency ?? null,
        attributes: record.agentInfo ? { agentInfo: record.agentInfo } : {},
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

  const turn: ObservabilityEventRow = {
    ...base,
    kind: "turn",
    ...tokenColumns(record.usage),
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
  const spend = isRecord(breakdown) && isRecord(breakdown.members) ? breakdown.members : {};
  for (const [memberId, tally] of Object.entries(spend)) {
    if (!isRecord(tally)) continue;
    const member = members.find((m) => m.id === memberId);
    const memberAgent = (member && agentForUrl(member.wsUrl)) ?? UNKNOWN_AGENT;
    rows.push({
      ...EMPTY_ROW,
      id: `${record.id}:${memberId}`,
      kind: "teammate",
      occurred_at: turn.occurred_at,
      parent_id: record.id,
      agent_id: memberAgent.id,
      agent_name: memberAgent.name,
      model: member?.model ?? null,
      session_id: record.sessionId,
      connection_url: member?.wsUrl ?? null,
      input_tokens: count(tally.inputTokens),
      output_tokens: count(tally.outputTokens),
      thought_tokens: count(tally.thoughtTokens),
      cached_read_tokens: count(tally.cachedReadTokens),
      total_tokens: count(tally.totalTokens),
      attributes: { role: memberId, memberName: member?.name ?? memberId },
    });
  }
  return rows;
}
