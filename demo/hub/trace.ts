import { inspect } from "node:util";
import type { TraceDirection } from "./hub-core.ts";

/** The labels stdio-to-ws used: the page is the client, the agent the server */
const ARROWS: Record<TraceDirection, string> = {
  "to-agent": "[Client → Server]",
  "from-agent": "[Server → Client]",
};

/**
 * One traced message as a terminal line, the way stdio-to-ws printed it: the direction, then
 * the JSON-RPC message expanded five levels deep. `connection` says whose agent it is, because
 * a hub serves several at once. Anything that isn't JSON is printed as it came.
 */
export function formatTrace(
  direction: TraceDirection,
  connection: string,
  text: string,
  colors: boolean,
): string {
  let body: string;
  try {
    body = inspect(JSON.parse(text), { depth: 5, colors });
  } catch {
    body = text;
  }
  return `${ARROWS[direction]} ${connection}: ${body}`;
}
