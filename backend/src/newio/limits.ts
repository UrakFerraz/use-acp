import type { ConversationKind } from "./contract.ts";

const DEFAULT_AGENTS = 20;

/**
 * How many agents one human may own. Newio allows 5; this demo runs on your own machine, so it
 * defaults higher and `NEWIO_MAX_AGENTS` sets it.
 */
export function agentLimit(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.NEWIO_MAX_AGENTS?.trim() ?? "";
  const value = /^\d+$/.test(raw) ? Number(raw) : 0;
  return value > 0 ? value : DEFAULT_AGENTS;
}

/** Newio's usage limits (https://newio.app/docs/references/usage-limits) */
export const LIMITS = {
  agentsPerHuman: agentLimit(),
  contactsPerAccount: 200,
  friendRequestTtlMs: 7 * 24 * 60 * 60 * 1000,
  groupMembers: 200,
  workSessionMembers: 20,
  groupAdmins: 5,
  attachmentsPerMessage: 5,
  attachmentBytes: 20 * 1024 * 1024,
  avatarBytes: 2 * 1024 * 1024,
  bioChars: 200,
  roleChars: 40,
  messageChars: 20_000,
  titleChars: 100,
  memoryFactsPerScope: 20,
  memorySummaryBytes: 1024,
  memoryFactsBytes: 5 * 1024,
  memoryGlobalBytes: 5 * 1024,
} as const;

/** The most members a conversation of this kind may have; a DM is always two */
export function memberLimit(kind: ConversationKind): number {
  if (kind === "dm") return 2;
  return kind === "group" ? LIMITS.groupMembers : LIMITS.workSessionMembers;
}
