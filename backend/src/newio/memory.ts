import { LIMITS } from "./limits.ts";

export type MemoryScope = "global" | "user" | "conversation";

const bytes = (text: string) => Buffer.byteLength(text, "utf8");

/**
 * Why a scope's memory would break Newio's limits after a change, or null when it fits:
 * 20 facts per scope, a 1 KB summary, 5 KB of facts, and 5 KB for all of global memory.
 */
export function memoryLimitError(
  scope: MemoryScope,
  summary: string | null,
  facts: string[],
): string | null {
  if (facts.length > LIMITS.memoryFactsPerScope) {
    return `A scope holds at most ${LIMITS.memoryFactsPerScope} facts`;
  }
  if (summary && bytes(summary) > LIMITS.memorySummaryBytes) {
    return `A summary is at most ${LIMITS.memorySummaryBytes / 1024} KB`;
  }
  const factBytes = facts.reduce((sum, fact) => sum + bytes(fact), 0);
  if (factBytes > LIMITS.memoryFactsBytes) {
    return `A scope's facts are at most ${LIMITS.memoryFactsBytes / 1024} KB`;
  }
  if (scope === "global" && factBytes + (summary ? bytes(summary) : 0) > LIMITS.memoryGlobalBytes) {
    return `Global memory is at most ${LIMITS.memoryGlobalBytes / 1024} KB`;
  }
  return null;
}
