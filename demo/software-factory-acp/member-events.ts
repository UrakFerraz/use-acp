import type { SessionUpdate } from "@agentclientprotocol/sdk";

/**
 * One finished tool call, as reported by a role's member during a phase. `execute.ts` logs one
 * of these per span (via the tracer's `event` call, type "tool_call") so the swimlane can show
 * what an agent actually did inside a phase, not just its final envelope.
 */
export interface ToolCallSpan {
  label: string;
  toolCallId: string;
  args: unknown;
  resultSnippet: string;
  ok: boolean;
  startedAt: number;
  endedAt: number;
}

interface OpenSpan {
  label: string;
  toolCallId: string;
  args: unknown;
  startedAt: number;
}

function snippetOf(update: SessionUpdate & { sessionUpdate: "tool_call_update" }): string {
  const content = update.content ?? [];
  return content
    .flatMap((item) =>
      item.type === "content" && item.content.type === "text" ? [item.content.text] : [],
    )
    .join("\n")
    .slice(0, 2000);
}

/**
 * Pure state machine that pairs a `tool_call` update with its later `tool_call_update`
 * (identified by `toolCallId`) into one finished ToolCallSpan. A member can run several tool
 * calls concurrently (or none at all, for an agent that only replies with text), so this tracks
 * every open call by id rather than assuming a single one in flight.
 */
export class ToolCallTracker {
  #open = new Map<string, OpenSpan>();
  #finished: ToolCallSpan[] = [];

  /** Feeds one raw update from a member's session. Non tool-call updates are ignored. */
  observe(update: SessionUpdate, now: number = Date.now()): void {
    if (update.sessionUpdate === "tool_call") {
      this.#open.set(update.toolCallId, {
        label: update.title,
        toolCallId: update.toolCallId,
        args: update.rawInput,
        startedAt: now,
      });
      return;
    }
    if (update.sessionUpdate === "tool_call_update") {
      const open = this.#open.get(update.toolCallId);
      if (!open) return; // an update for a call this tracker never saw start; nothing to close
      if (update.status !== "completed" && update.status !== "failed") return; // still in progress
      this.#open.delete(update.toolCallId);
      this.#finished.push({
        label: update.title ?? open.label,
        toolCallId: open.toolCallId,
        args: open.args,
        resultSnippet: snippetOf(update),
        ok: update.status === "completed",
        startedAt: open.startedAt,
        endedAt: now,
      });
    }
  }

  /** Every span finished since the last `flush()`/`drain()`, without clearing anything open. */
  peek(): ToolCallSpan[] {
    return [...this.#finished];
  }

  /**
   * Force-closes any still-open spans (e.g. at phase end, when a member stopped mid tool call)
   * and returns every span finished so far — forced ones marked `ok: false` since their real
   * outcome is unknown.
   */
  flush(now: number = Date.now()): ToolCallSpan[] {
    for (const open of this.#open.values()) {
      this.#finished.push({
        label: open.label,
        toolCallId: open.toolCallId,
        args: open.args,
        resultSnippet: "",
        ok: false,
        startedAt: open.startedAt,
        endedAt: now,
      });
    }
    this.#open.clear();
    return this.drain();
  }

  /** Every finished span, clearing them out so the next drain only returns new ones. */
  drain(): ToolCallSpan[] {
    const spans = this.#finished;
    this.#finished = [];
    return spans;
  }
}
