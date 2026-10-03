import { peekHash } from "./route.ts";

/** Peek windows this page opened, by agent, so a second click focuses instead of reopening */
const opened = new Map<string, Window>();

/** The address of an agent's Peek window: this same app, on the Peek hash */
export function peekUrl(agentId: string): string {
  const { origin, pathname, search } = window.location;
  return `${origin}${pathname}${search}${peekHash({ agentId, page: "conversations", conversationId: null })}`;
}

/**
 * Opens an agent's Peek window (Newio's separate, read-only "Peek — <agent>" window). One window
 * per agent: asking again brings the existing one to the front. Returns false when the browser
 * blocked the popup, so the caller can fall back to the in-page overlay.
 */
export function openPeek(agentId: string): boolean {
  const existing = opened.get(agentId);
  if (existing && !existing.closed) {
    existing.focus();
    return true;
  }
  const win = window.open(peekUrl(agentId), `newio-peek-${agentId}`, "popup,width=1200,height=800");
  if (!win) return false;
  opened.set(agentId, win);
  win.focus();
  return true;
}
