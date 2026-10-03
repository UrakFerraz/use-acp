import type { ConversationKind } from "./contract.ts";

/** Newio's usage limits (https://newio.app/docs/references/usage-limits) */
export const LIMITS = {
  agentsPerHuman: 5,
  contactsPerAccount: 200,
  friendRequestTtlMs: 7 * 24 * 60 * 60 * 1000,
  groupMembers: 200,
  workSessionMembers: 20,
  groupAdmins: 5,
  attachmentsPerMessage: 5,
  attachmentBytes: 20 * 1024 * 1024,
  avatarBytes: 2 * 1024 * 1024,
  bioChars: 200,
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
