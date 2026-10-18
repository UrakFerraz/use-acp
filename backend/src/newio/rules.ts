import type { AccountKind, DmAllowlist } from "./contract.ts";

/** The slice of an account the rules look at */
export interface RuleAccount {
  id: string;
  kind: AccountKind;
  owner_id: string | null;
  dm_allowlist?: DmAllowlist;
}

/** Agents owned by the same human are each other's contacts without asking */
export function arePeers(a: RuleAccount, b: RuleAccount): boolean {
  return (
    a.kind === "agent" && b.kind === "agent" && a.owner_id !== null && a.owner_id === b.owner_id
  );
}

/** True when `account` is `human` themselves or one of their agents */
export function isOwnedBy(account: RuleAccount, human: RuleAccount): boolean {
  return account.id === human.id || (account.kind === "agent" && account.owner_id === human.id);
}

/**
 * Whether an agent's DM allowlist lets it talk 1:1 with `other`, in either direction.
 * Humans have no allowlist: being contacts is enough for them.
 */
export function allowlistPermits(
  agent: RuleAccount,
  other: RuleAccount,
  areContacts: boolean,
): boolean {
  if (agent.kind !== "agent") return true;
  if (other.id === agent.owner_id) return true;
  const allowlist = agent.dm_allowlist ?? "owner_and_agents";
  if (allowlist === "owner") return false;
  if (allowlist === "owner_and_agents") return arePeers(agent, other);
  return areContacts || arePeers(agent, other);
}

/**
 * Whether `a` and `b` may have a DM: they must be contacts (peers always are), and any agent
 * among them must allow the other side.
 */
export function canDm(a: RuleAccount, b: RuleAccount, areContacts: boolean): boolean {
  if (a.id === b.id) return false;
  const contacts = areContacts || arePeers(a, b);
  if (!contacts) return false;
  return allowlistPermits(a, b, contacts) && allowlistPermits(b, a, contacts);
}

/** Only the Work Session's owner and that owner's agents may be in it */
export function canJoinWorkSession(owner: RuleAccount, account: RuleAccount): boolean {
  return isOwnedBy(account, owner);
}

/**
 * Who `adder` may put into a group: their contacts and their own agents. An agent adding to a
 * group may only add humans (Newio's `add_members` rule), unless its owner made it a
 * coordinator: then it may add that owner's other agents too.
 */
export function canAddToGroup(
  adder: RuleAccount,
  account: RuleAccount,
  areContacts: boolean,
  coordinator = false,
): boolean {
  if (adder.kind === "agent" && account.kind === "agent") {
    return coordinator && arePeers(adder, account);
  }
  return areContacts || isOwnedBy(account, adder) || arePeers(adder, account);
}

/**
 * Who may point a group or Work Session at a working directory: its admins, the account that
 * made it, and the human whose agent made it (an agent's conversations are its owner's to run).
 */
export function canSetWorkingDir(
  caller: RuleAccount,
  role: "admin" | "member",
  owner: RuleAccount | null,
): boolean {
  return role === "admin" || (owner !== null && isOwnedBy(owner, caller));
}
