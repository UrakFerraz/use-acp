import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { KanbanAdwId, KanbanCard } from "../../backend/src/kanban/contract.ts";
import { type FactoryOutputs, factoryMeta, factoryOutputs } from "../lib/factory-meta.ts";
import { AcpMember } from "../teams-acp/acp-member.ts";
import { factoryRequest } from "./request.ts";

/** How one factory turn ended, before the worker looks up the run's record */
export type FactoryTurnEnd =
  | {
      kind: "finished";
      stopReason: string;
      /** The factory's run id, if a run started */
      adwRunId: string | null;
      /** The factory's closing chat line (✅ / ❌ / ⏹ / ⚠ ...), if it sent one */
      summary: string | null;
      /** What the run left for the card: the branch it pushed, the release it made */
      outputs?: FactoryOutputs;
    }
  /** The factory refused the prompt (workspace busy, bad config, missing folder) or was unreachable */
  | { kind: "error"; message: string; adwRunId: string | null };

export interface FactoryRunHandle {
  cancel(): Promise<void>;
  done: Promise<FactoryTurnEnd>;
}

export interface FactoryStartHooks {
  /** The run started: its ACP session and the factory's run id */
  onStarted: (ids: { acpSessionId: string; adwRunId: string }) => void;
}

/** Starts factory runs. The worker only ever sees this, so its tests use a fake. */
export interface FactoryRunner {
  start(card: KanbanCard, adw: KanbanAdwId, hooks: FactoryStartHooks): FactoryRunHandle;
}

const SUMMARY = /^(✅|❌|⏹|⚠)/u;

/**
 * Runs a card on the Software Factory through its ACP hub. Each card gets a connection of its
 * own; the hub (no client id) starts a factory process per connection, so cards in different
 * folders run side by side, and the factory's own folder lock keeps one run per folder.
 *
 * The session opens in the card's folder (`newSession({ cwd })`): nothing else about the factory
 * changes, not its launch --workspace, nor any other session.
 */
export class AcpFactoryRunner implements FactoryRunner {
  readonly wsUrl: string;
  readonly #log: (line: string) => void;

  constructor(wsUrl: string, log: (line: string) => void = () => {}) {
    this.wsUrl = wsUrl;
    this.#log = log;
  }

  start(card: KanbanCard, adw: KanbanAdwId, hooks: FactoryStartHooks): FactoryRunHandle {
    let adwRunId: string | null = null;
    let summary: string | null = null;
    let outputs: FactoryOutputs | undefined;
    const member: AcpMember = new AcpMember(
      `kanban:${card.id}`,
      this.wsUrl,
      card.folder,
      {},
      {
        logTag: "kanban-worker",
        onUpdate: (update: SessionUpdate) => {
          if (!adwRunId) {
            const meta = factoryMeta(update as { _meta?: Record<string, unknown> | null });
            if (meta && member.sessionId) {
              adwRunId = meta.adwId;
              hooks.onStarted({ acpSessionId: member.sessionId, adwRunId });
            }
          }
          if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
            const line = update.content.text.trim();
            if (SUMMARY.test(line)) summary = line;
            outputs =
              factoryOutputs(update as { _meta?: Record<string, unknown> | null }) ?? outputs;
          }
        },
      },
    );

    const done = (async (): Promise<FactoryTurnEnd> => {
      try {
        const reply = await member.ask(factoryRequest(card, adw));
        return {
          kind: "finished",
          stopReason: reply.stopReason,
          adwRunId,
          summary,
          ...(outputs ? { outputs } : {}),
        };
      } catch (error) {
        return { kind: "error", message: explain(errorMessage(error), this.wsUrl), adwRunId };
      } finally {
        member.close();
      }
    })();

    return {
      done,
      cancel: async () => {
        this.#log(`cancelling ${card.id}`);
        await member.cancel().catch(() => {});
      },
    };
  }
}

/** An ACP error arrives as a JSON-RPC error object ({ code, message, data }), not an Error */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const { message, data } = error as { message?: unknown; data?: unknown };
    const detail =
      data && typeof data === "object" && "details" in data
        ? String((data as { details: unknown }).details)
        : "";
    if (typeof message === "string")
      return detail && !message.includes(detail) ? `${message}: ${detail}` : message;
  }
  return String(error);
}

/** A connection failure says which hub to start, like the factory's own "start its bridge" */
function explain(message: string, wsUrl: string): string {
  if (
    /ECONNREFUSED|ENOTFOUND|socket hang up|Unexpected server response|closed before/i.test(message)
  ) {
    return `can't reach the Software Factory at ${wsUrl} -- start its hub (${message})`;
  }
  return message;
}
