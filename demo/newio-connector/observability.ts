import type { Implementation, Usage, UsageUpdate } from "@agentclientprotocol/sdk";
import type { AgentType, NewioAgent } from "../../backend/src/newio/contract.ts";
import { sessionKind } from "../../backend/src/newio/routing.ts";
import { agentTypeLabel } from "../lib/newio/agent-types.ts";
import type { ObservabilityEventRow } from "../lib/observability-events.ts";
import { extraModels, snapshotModel, usageDetail } from "../lib/observability-meta.ts";
import {
  createObservabilityReporter,
  type ObservabilityReporter,
  type ObservabilityReporterOptions,
} from "../lib/observability-reporter.ts";

/**
 * Newio agents in the demo's observability (`observability_events`). The connector drives each
 * agent over ACP itself, outside the tab that reports the chat's own sessions, so it reports
 * here: every prompt a session takes is a `turn`, and every change in its window a `context`
 * snapshot. A route-key session is one ACP session, so it is a root session of its own, under
 * the `newio` harness.
 *
 * Observability must never fail a turn: every method swallows and logs its own errors.
 */
export interface NewioObservability {
  turn(turn: NewioTurn): void;
  context(snapshot: NewioSnapshot): void;
  /** Sends what is queued, waiting at most `timeoutMs`; rows that did not make it are dropped. */
  close(timeoutMs?: number): Promise<void>;
}

/** The session a row belongs to, as the runtime knows it. */
export interface NewioScope {
  agent: Pick<NewioAgent, "id" | "username" | "display_name" | "runtime">;
  /** The ACP session id: the row's session and context */
  sessionId: string;
  routeKey: string;
  model: string | null;
  effort: string | null;
  /** Who the agent said it was in `initialize`, so rows can be told apart by adapter version */
  agentInfo?: Implementation | null;
}

/** One finished prompt turn, as agent-runtime.ts saw it. */
export interface NewioTurn extends NewioScope {
  id: string;
  startedAt: number;
  endedAt: number;
  /** When the first chunk of the agent's answer arrived; null when it sent none */
  firstChunkAt: number | null;
  /** When its first output of any kind arrived, thinking included */
  firstOutputAt?: number | null;
  /** How long the turn waited on its owner's answers, and how many it asked for */
  permissionWaitMs?: number;
  permissionRequests?: number;
  /** The prompt response's `_meta`, where an agent can attach anything it likes */
  meta?: Record<string, unknown> | null;
  /**
   * Set when `usage` is the whole turn as read from the agent's own record (engine-usage.ts),
   * with what the agent itself reported: only its last model call.
   */
  usageScope?: "turn";
  usageSource?: "engine_log";
  modelCalls?: number;
  modelExact?: string | null;
  reportedUsage?: Usage | null;
  toolCalls: number;
  stopReason: string | null;
  usage: Usage | null;
  error: string | null;
  /** The conversation the turn answers; null for a private turn (memory, handoff, compact) */
  conversationId: string | null;
  /** Platform events delivered in this one prompt */
  events: number;
}

export interface NewioSnapshot extends NewioScope {
  id: string;
  at: number;
  usage: UsageUpdate;
  /** The turn in flight when the update arrived, else the last one finished; null before any */
  turnId: string | null;
  /** The update's `_meta` */
  meta?: Record<string, unknown> | null;
}

export const EVENTS_PATH = "/api/observability/events";

/** NEWIO_OBSERVABILITY_URL, else the events route on the backend that serves NEWIO_API. */
export function observabilityEndpoint(
  apiBase: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.NEWIO_OBSERVABILITY_URL?.trim();
  if (explicit) return explicit;
  return new URL(EVENTS_PATH, apiBase).toString();
}

// The demo's own id for the same coding agent, so both land in one group and filter
const AGENT_IDS: Partial<Record<AgentType, string>> = { "claude-code": "claude" };

const EMPTY_ROW = {
  parent_id: null,
  connection_url: null,
  context_parent_id: null,
  vendor: null,
  included_in_parent: false,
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

function scopeColumns(scope: NewioScope) {
  const type = scope.agent.runtime?.type ?? "custom";
  return {
    ...EMPTY_ROW,
    agent_id: AGENT_IDS[type] ?? type,
    agent_name: agentTypeLabel(type),
    model: scope.model,
    effort: scope.effort,
    session_id: scope.sessionId,
    context_id: scope.sessionId,
    context_kind: "session" as const,
    // A root context normally has no label; this one has no chat title to go by either
    context_label: `@${scope.agent.username} · ${scope.routeKey}`,
    harness: "newio",
  };
}

function scopeAttributes(scope: NewioScope): Record<string, unknown> {
  return {
    newioAgentId: scope.agent.id,
    username: scope.agent.username,
    displayName: scope.agent.display_name,
    routeKey: scope.routeKey,
    sessionKind: sessionKind(scope.routeKey),
    ...(scope.agentInfo ? { agentInfo: scope.agentInfo } : {}),
  };
}

const elapsed = (from: number, to: number | null | undefined) =>
  to === null || to === undefined ? null : Math.max(0, Math.round(to - from));

const withMeta = (meta: Record<string, unknown> | null | undefined) =>
  meta && Object.keys(meta).length > 0 ? { meta } : {};

/** The `turn` row for one prompt a Newio session took. */
export function newioTurnRow(turn: NewioTurn): ObservabilityEventRow {
  const usage = turn.usage;
  const detail = usageDetail(turn.meta);
  return {
    ...scopeColumns(turn),
    id: turn.id,
    kind: "turn",
    occurred_at: new Date(turn.endedAt).toISOString(),
    input_tokens: usage?.inputTokens ?? null,
    output_tokens: usage?.outputTokens ?? null,
    thought_tokens: usage?.thoughtTokens ?? null,
    cached_read_tokens: usage?.cachedReadTokens ?? null,
    cached_write_tokens: usage?.cachedWriteTokens ?? null,
    total_tokens: usage?.totalTokens ?? null,
    // Left out unless known: the backend goes by the agent (migration 012)
    ...(turn.usageScope || detail.usage_scope
      ? { usage_scope: turn.usageScope ?? detail.usage_scope }
      : {}),
    usage_source: turn.usageSource ?? (usage ? "acp" : null),
    model_exact: turn.modelExact ?? detail.model_exact ?? null,
    model_calls: turn.modelCalls ?? detail.model_calls ?? null,
    started_at: new Date(turn.startedAt).toISOString(),
    ended_at: new Date(turn.endedAt).toISOString(),
    duration_ms: Math.max(0, Math.round(turn.endedAt - turn.startedAt)),
    first_chunk_ms: elapsed(turn.startedAt, turn.firstChunkAt),
    first_output_ms: elapsed(turn.startedAt, turn.firstOutputAt),
    permission_wait_ms: turn.permissionWaitMs ?? null,
    permission_requests: turn.permissionRequests ?? null,
    tool_calls: turn.toolCalls,
    stop_reason: turn.stopReason,
    error: turn.error,
    interrupted: turn.stopReason === "cancelled",
    attributes: {
      ...scopeAttributes(turn),
      conversationId: turn.conversationId,
      events: turn.events,
      internal: turn.conversationId === null,
      ...withMeta(turn.meta),
      ...(turn.reportedUsage ? { reportedUsage: turn.reportedUsage } : {}),
    },
  };
}

/**
 * One `agent_turn` row per model that spent tokens during the turn besides the one its usage is
 * for (Claude Code's small model, a sub-agent on another model). The turn's usage leaves them
 * out, so they are counted on top of it, each under its own model.
 */
export function newioModelRows(turn: NewioTurn): ObservabilityEventRow[] {
  return extraModels(turn.meta).map(({ model, usage }) => ({
    ...scopeColumns(turn),
    id: `${turn.id}:${model}`,
    kind: "agent_turn",
    parent_id: turn.id,
    occurred_at: new Date(turn.endedAt).toISOString(),
    model,
    model_exact: model,
    effort: null,
    context_id: `${turn.sessionId}:${model}`,
    context_parent_id: turn.sessionId,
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
    attributes: { ...scopeAttributes(turn), conversationId: turn.conversationId },
  }));
}

/**
 * The `context` row for one `usage_update`. Its cost is the ACP session's running total; the
 * backend turns consecutive totals of one context into deltas.
 */
export function newioContextRow(snapshot: NewioSnapshot): ObservabilityEventRow {
  const cost = snapshot.usage.cost;
  return {
    ...scopeColumns(snapshot),
    id: snapshot.id,
    kind: "context",
    occurred_at: new Date(snapshot.at).toISOString(),
    context_used: snapshot.usage.used,
    context_size: snapshot.usage.size,
    cost_amount: cost?.amount ?? null,
    cost_currency: cost?.currency ?? null,
    model_exact: snapshotModel(snapshot.meta),
    attributes: {
      ...scopeAttributes(snapshot),
      ...(snapshot.turnId ? { turnId: snapshot.turnId } : {}),
      ...withMeta(snapshot.meta),
    },
  };
}

const log = (what: string, error: unknown) =>
  console.error(
    `[newio-connector] observability: ${what} (${error instanceof Error ? error.message : String(error)})`,
  );

/** A NewioObservability over the demo's row reporter. */
export function createNewioObservability(
  options: ObservabilityReporterOptions & { reporter?: ObservabilityReporter } = {},
): NewioObservability {
  const reporter = options.reporter ?? createObservabilityReporter(options);
  return {
    turn(turn) {
      try {
        reporter.push([newioTurnRow(turn), ...newioModelRows(turn)]);
      } catch (error) {
        log("could not record a turn", error);
      }
    },
    context(snapshot) {
      try {
        reporter.push([newioContextRow(snapshot)]);
      } catch (error) {
        log("could not record a context snapshot", error);
      }
    },
    async close(timeoutMs = 5000) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          reporter.flush(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } catch (error) {
        log("flush failed", error);
      } finally {
        clearTimeout(timer);
        const left = reporter.pending().length;
        if (left > 0) log(`dropping ${left} rows the backend never took`, "unreachable");
        reporter.dispose();
      }
    },
  };
}
