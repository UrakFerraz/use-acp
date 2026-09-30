import type { SessionUpdate } from "@agentclientprotocol/sdk";

/**
 * One finished tool call, as a member's agent reported it: the `tool_call` that opened it and
 * the `tool_call_update` that closed it, folded into one record with its real span (upstream's
 * agent_pi.ToolCallTracker, over ACP updates instead of pi's JSONL).
 */
export interface ToolCallSpan {
  /** The agent's title for the call ("Read src/app.ts", "bash: pnpm test") */
  label: string;
  /** ACP's ToolKind (read, edit, execute, search, ...), the closest thing to a tool name */
  tool: string;
  toolCallId: string;
  args: unknown;
  resultSnippet: string;
  ok: boolean;
  /** epoch ms */
  startedAt: number;
  endedAt: number;
}

interface OpenSpan {
  label: string;
  tool: string;
  toolCallId: string;
  args: unknown;
  startedAt: number;
}

const SNIPPET_CHARS = 2000;

function snippetOf(update: SessionUpdate & { sessionUpdate: "tool_call_update" }): string {
  const content = update.content ?? [];
  return content
    .flatMap((item) =>
      item.type === "content" && item.content.type === "text" ? [item.content.text] : [],
    )
    .join("\n")
    .slice(0, SNIPPET_CHARS);
}

/**
 * Pairs each `tool_call` with its later terminal `tool_call_update` (by `toolCallId`). A member
 * can run several calls concurrently, or none at all, so every open call is tracked by id.
 * `observe` returns the span a terminal update just closed, so the caller can trace it the
 * moment it ends rather than after the whole turn.
 */
export class ToolCallTracker {
  #open = new Map<string, OpenSpan>();

  /** Feeds one raw update; returns the span it finished, if it finished one. */
  observe(update: SessionUpdate, now: number = Date.now()): ToolCallSpan | undefined {
    if (update.sessionUpdate === "tool_call") {
      const span: OpenSpan = {
        label: update.title,
        tool: update.kind ?? "other",
        toolCallId: update.toolCallId,
        args: update.rawInput,
        startedAt: now,
      };
      this.#open.set(update.toolCallId, span);
      // Some agents report a call that is already over in its first update
      if (update.status === "completed" || update.status === "failed") {
        this.#open.delete(update.toolCallId);
        return { ...span, resultSnippet: "", ok: update.status === "completed", endedAt: now };
      }
      return undefined;
    }
    if (update.sessionUpdate !== "tool_call_update") return undefined;

    const open = this.#open.get(update.toolCallId);
    if (!open) return undefined; // an update for a call this tracker never saw start
    if (update.rawInput !== undefined) open.args = update.rawInput;
    if (update.title) open.label = update.title;
    if (update.status !== "completed" && update.status !== "failed") return undefined;
    this.#open.delete(update.toolCallId);
    return {
      ...open,
      resultSnippet: snippetOf(update),
      ok: update.status === "completed",
      endedAt: now,
    };
  }

  /** How many calls are open right now. */
  get openCount(): number {
    return this.#open.size;
  }

  /**
   * Force-closes every still-open call (the turn ended mid tool call, or was cancelled), marked
   * `ok: false` since its real outcome is unknown.
   */
  flush(now: number = Date.now()): ToolCallSpan[] {
    const spans = [...this.#open.values()].map((open) => ({
      ...open,
      resultSnippet: "",
      ok: false,
      endedAt: now,
    }));
    this.#open.clear();
    return spans;
  }
}
