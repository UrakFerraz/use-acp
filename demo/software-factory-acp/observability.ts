import type { Usage } from "@agentclientprotocol/sdk";
import type { ObservabilityEventRow } from "../lib/observability-events.ts";
import {
  createObservabilityReporter,
  type ObservabilityReporter,
  type ObservabilityReporterOptions,
} from "../lib/observability-reporter.ts";
import { type AgentConfig, thinkingToEffort } from "./config.ts";
import type { MemberLike } from "./member-pool.ts";
import { DEFAULT_API_URL } from "./tracer.ts";

/**
 * The factory's spend in the demo's observability (`observability_events`), next to the chat's
 * own rows: every send an agent makes is an `agent_turn` in that agent's own context window, a
 * child of the chat session that started the run. The chat's turn carries no tokens of its own
 * (the factory answers with a bare stopReason), so these rows are not inside any turn
 * (`included_in_parent` false) and are what the session's totals add up.
 *
 * Observability must never fail a run: every method swallows and logs its own errors.
 */
export interface FactoryObservability {
  agentSend(send: FactorySend): void;
  /** Sends what is queued, waiting at most `timeoutMs`; rows that did not make it are dropped. */
  close(timeoutMs?: number): Promise<void>;
}

/** One agent send, as agents.ts saw it. */
export interface FactorySend {
  adwId: string;
  phaseId: string;
  /** 1-based, per phase and agent: a phase's JSON fixes and gate corrections are sends too */
  n: number;
  attempt: number;
  /** The chat session that started the run, when the run came from one */
  acpSessionId: string | undefined;
  agent: Pick<AgentConfig, "name" | "coding_agent" | "model" | "thinking" | "purpose">;
  member: Pick<
    MemberLike,
    "sessionId" | "lastContext" | "lastCost" | "lastCostCurrency" | "running"
  >;
  reply: {
    usage?: Usage;
    durationMs: number;
    toolCalls: string[];
    stopReason: string;
  };
  endedAt: Date;
}

export const EVENTS_PATH = "/api/observability/events";
const INGEST_PATH = "/api/factory/ingest";

/**
 * FACTORY_OBSERVABILITY_URL, else the tracer's API with its ingest path swapped for the events
 * route, since both live on the same backend.
 */
export function observabilityEndpoint(
  tracerApiUrl: string = DEFAULT_API_URL,
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.FACTORY_OBSERVABILITY_URL?.trim();
  if (explicit) return explicit;
  if (tracerApiUrl.endsWith(INGEST_PATH)) {
    return `${tracerApiUrl.slice(0, -INGEST_PATH.length)}${EVENTS_PATH}`;
  }
  return new URL(EVENTS_PATH, tracerApiUrl).toString();
}

const EMPTY_ROW = {
  parent_id: null,
  agent_name: null,
  connection_url: null,
  vendor: null,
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

/**
 * The rows for one send: its `agent_turn`, and a `context` snapshot of the agent's window when
 * its agent reported one. The snapshot's cost is the agent session's running total; the backend
 * turns consecutive totals of one context into deltas.
 */
export function factoryRows(send: FactorySend): ObservabilityEventRow[] {
  const { agent, member, reply } = send;
  const sessionId = send.acpSessionId ?? `factory:${send.adwId}`;
  const id = `${send.adwId}:${send.phaseId}:${agent.name}:${send.n}`;
  const endedAt = send.endedAt.getTime();
  const scope = {
    ...EMPTY_ROW,
    occurred_at: send.endedAt.toISOString(),
    agent_id: agent.coding_agent,
    model: member.running?.model ?? agent.model ?? null,
    effort: member.running?.effort ?? thinkingToEffort(agent.thinking) ?? null,
    session_id: sessionId,
    context_id: member.sessionId ?? `${send.adwId}:${agent.name}`,
    context_parent_id: sessionId,
    context_kind: "factory_agent" as const,
    context_label: agent.name,
    harness: "software-factory",
    included_in_parent: false,
  };
  const usage = reply.usage;

  const rows: ObservabilityEventRow[] = [
    {
      ...scope,
      id,
      kind: "agent_turn",
      input_tokens: usage?.inputTokens ?? null,
      output_tokens: usage?.outputTokens ?? null,
      thought_tokens: usage?.thoughtTokens ?? null,
      cached_read_tokens: usage?.cachedReadTokens ?? null,
      cached_write_tokens: usage?.cachedWriteTokens ?? null,
      total_tokens: usage?.totalTokens ?? null,
      started_at: new Date(endedAt - reply.durationMs).toISOString(),
      ended_at: send.endedAt.toISOString(),
      duration_ms: Math.round(reply.durationMs),
      tool_calls: reply.toolCalls.length,
      stop_reason: reply.stopReason,
      attributes: {
        adwId: send.adwId,
        phaseId: send.phaseId,
        attempt: send.attempt,
        purpose: agent.purpose,
      },
    },
  ];

  if (member.lastContext) {
    const cost = member.lastCost;
    rows.push({
      ...scope,
      id: `${id}:ctx`,
      kind: "context",
      context_used: member.lastContext.used,
      context_size: member.lastContext.size,
      cost_amount: cost ?? null,
      cost_currency: cost === undefined ? null : (member.lastCostCurrency ?? "USD"),
      attributes: { adwId: send.adwId, phaseId: send.phaseId, turnId: id },
    });
  }
  return rows;
}

const log = (what: string, error: unknown) =>
  console.error(
    `[software-factory] observability: ${what} (${error instanceof Error ? error.message : String(error)})`,
  );

/** A FactoryObservability over the demo's row reporter. */
export function createFactoryObservability(
  options: ObservabilityReporterOptions & { reporter?: ObservabilityReporter } = {},
): FactoryObservability {
  const reporter = options.reporter ?? createObservabilityReporter(options);
  return {
    agentSend(send) {
      try {
        reporter.push(factoryRows(send));
      } catch (error) {
        log("could not record a send", error);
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
