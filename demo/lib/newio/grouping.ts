import type { NewioMessage } from "../../../backend/src/newio/contract.ts";
import { daysBetween } from "./format.ts";

/** One row of a rendered thread */
export type ThreadItem =
  | { type: "day"; key: string; iso: string }
  | { type: "system"; key: string; message: NewioMessage }
  | { type: "group"; key: string; senderId: string; messages: NewioMessage[] };

/** Consecutive messages from one sender stay under one header for this long */
const RUN_GAP_MS = 5 * 60 * 1000;

/**
 * Lays a thread out the way Newio does: a separator per day, and each sender's consecutive
 * messages under one avatar and name. System lines ("added @leo") stand alone; a permission
 * request, thought or tool call joins the run of the agent that produced it.
 */
export function threadItems(messages: NewioMessage[]): ThreadItem[] {
  const items: ThreadItem[] = [];
  let lastDay: Date | null = null;
  let run: Extract<ThreadItem, { type: "group" }> | null = null;

  for (const message of messages) {
    const at = new Date(message.created_at);
    if (!lastDay || daysBetween(lastDay, at) !== 0) {
      items.push({ type: "day", key: `day-${message.id}`, iso: message.created_at });
      lastDay = at;
      run = null;
    }
    if (message.kind === "system") {
      items.push({ type: "system", key: message.id, message });
      run = null;
      continue;
    }
    const previous = run?.messages.at(-1);
    const continues =
      run !== null &&
      previous !== undefined &&
      run.senderId === message.sender_id &&
      at.getTime() - new Date(previous.created_at).getTime() < RUN_GAP_MS;
    if (continues && run) {
      run.messages.push(message);
    } else {
      run = { type: "group", key: message.id, senderId: message.sender_id, messages: [message] };
      items.push(run);
    }
  }
  return items;
}

/** Messages merged by id and kept in cursor order: the store's one way to add messages */
export function mergeMessages(current: NewioMessage[], incoming: NewioMessage[]): NewioMessage[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.cursor - b.cursor);
}
