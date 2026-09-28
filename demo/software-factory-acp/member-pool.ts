import type { SessionUpdate, Usage } from "@agentclientprotocol/sdk";
import { AcpMember } from "../teams-acp/acp-member.ts";
import type { RoleName } from "./adw-catalog.ts";
import type { RoleSpec } from "./roster.ts";

/** What a member reported for one delegated task, structurally compatible with AcpMember.ask()'s reply. */
export interface MemberLikeReply {
  text: string;
  toolCalls: string[];
  stopReason: "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
  usage?: Usage;
  durationMs: number;
}

/**
 * The surface `execute.ts` needs from a role's member, satisfied structurally by AcpMember (so
 * production code never imports a fake) and trivially fakeable in tests.
 */
export interface MemberLike {
  readonly id: string;
  readonly started: boolean;
  readonly sessionId?: string;
  readonly lastContext?: { used: number; size: number };
  ask(
    task: string,
    onText?: (text: string) => void,
    onToolCall?: (title: string) => void,
  ): Promise<MemberLikeReply>;
  cancel(): Promise<void>;
  close(): void;
}

/**
 * Adapts AcpMember (whose `started` isn't a field, just "has connected") to MemberLike, so the
 * pool below can report which roles are actually live for `cancelAll`/inspection without every
 * caller re-deriving it from `connected`.
 */
class AcpMemberAdapter implements MemberLike {
  #member: AcpMember;
  constructor(member: AcpMember) {
    this.#member = member;
  }
  get id(): string {
    return this.#member.id;
  }
  get started(): boolean {
    return this.#member.connected;
  }
  get sessionId(): string | undefined {
    return this.#member.sessionId;
  }
  get lastContext(): { used: number; size: number } | undefined {
    return this.#member.lastContext;
  }
  ask(
    task: string,
    onText?: (text: string) => void,
    onToolCall?: (title: string) => void,
  ): Promise<MemberLikeReply> {
    return this.#member.ask(task, onText, onToolCall) as Promise<MemberLikeReply>;
  }
  cancel(): Promise<void> {
    return this.#member.cancel();
  }
  close(): void {
    this.#member.close();
  }
}

export type MemberFactory = (role: RoleSpec) => MemberLike;

function defaultFactory(
  role: RoleSpec,
  workspace: string,
  onUpdate?: (update: SessionUpdate) => void,
) {
  return (): MemberLike =>
    new AcpMemberAdapter(
      new AcpMember(
        role.role,
        role.wsUrl,
        workspace,
        { model: role.model, effort: role.effort },
        { logTag: "software-factory-acp", onUpdate },
      ),
    );
}

/**
 * One AcpMember per role, created lazily and reused across every phase of a run: the whole point
 * of the pool is that a role's session (and therefore its context) survives from `plan` through
 * `commit_build`, so a JSON-fix or gate-correction resend goes back to the same conversation.
 */
export class MemberPool {
  #roles: Record<RoleName, RoleSpec>;
  #make: (role: RoleSpec) => MemberLike;
  #members = new Map<RoleName, MemberLike>();
  #onUpdate: ((role: RoleName, update: SessionUpdate) => void) | undefined;

  constructor(
    roles: Record<RoleName, RoleSpec>,
    workspace: string,
    opts: {
      factory?: MemberFactory;
      onUpdate?: (role: RoleName, update: SessionUpdate) => void;
    } = {},
  ) {
    this.#roles = roles;
    this.#onUpdate = opts.onUpdate;
    this.#make =
      opts.factory ??
      ((role: RoleSpec) =>
        defaultFactory(role, workspace, (update) => this.#onUpdate?.(role.role, update))());
  }

  /** The role's member, creating (but not yet connecting) it on first use. */
  get(role: RoleName): MemberLike {
    let member = this.#members.get(role);
    if (!member) {
      const spec = this.#roles[role];
      if (!spec) throw new Error(`MemberPool: no role "${role}" configured for this run`);
      member = this.#make(spec);
      this.#members.set(role, member);
    }
    return member;
  }

  /** Every member created so far (whether or not it has connected yet). */
  active(): MemberLike[] {
    return [...this.#members.values()];
  }

  async cancelAll(): Promise<void> {
    await Promise.all(this.active().map((m) => m.cancel().catch(() => {})));
  }

  closeAll(): void {
    for (const member of this.active()) member.close();
    this.#members.clear();
  }
}
