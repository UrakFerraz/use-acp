import type { SessionUpdate, Usage } from "@agentclientprotocol/sdk";
import { AcpMember } from "../teams-acp/acp-member.ts";
import type { AgentName } from "./adw-catalog.ts";
import { type AgentConfig, thinkingToEffort, toAcpMcpServers, wsUrlFor } from "./config.ts";

/** What a member reported for one prompt turn, structurally compatible with AcpMember.ask(). */
export interface MemberLikeReply {
  text: string;
  toolCalls: string[];
  stopReason: "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled";
  usage?: Usage;
  durationMs: number;
}

/**
 * The surface agents.ts needs from an agent's member, satisfied structurally by AcpMember (so
 * production code never imports a fake) and trivially fakeable in tests.
 */
export interface MemberLike {
  readonly id: string;
  readonly started: boolean;
  readonly sessionId?: string;
  readonly lastContext?: { used: number; size: number };
  /** The session's cumulative cost, as its agent last reported it */
  readonly lastCost?: number;
  /** The currency of `lastCost` */
  readonly lastCostCurrency?: string;
  /** The model and effort the agent says it runs on, once connected */
  readonly running?: { model?: string; effort?: string };
  ask(task: string): Promise<MemberLikeReply>;
  cancel(): Promise<void>;
  close(): void;
}

/**
 * Adapts AcpMember (whose `started` is just "has connected") to MemberLike, so the pool can
 * report which agents are actually live.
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
  get lastCost(): number | undefined {
    return this.#member.lastCost;
  }
  get lastCostCurrency(): string | undefined {
    return this.#member.lastCostCurrency;
  }
  get running(): { model?: string; effort?: string } {
    return this.#member.running;
  }
  ask(task: string): Promise<MemberLikeReply> {
    return this.#member.ask(task) as Promise<MemberLikeReply>;
  }
  cancel(): Promise<void> {
    return this.#member.cancel();
  }
  close(): void {
    this.#member.close();
  }
}

export type MemberFactory = (agent: AgentConfig) => MemberLike;

/**
 * One member per agent, created lazily and reused across every phase of a run: an agent's
 * session (and therefore its context) survives from `plan` through `commit_docs`, so a JSON-fix
 * or gate-correction resend goes back into the same conversation -- upstream's rule that
 * corrections continue the SAME session.
 */
export class MemberPool {
  #agents: Map<AgentName, AgentConfig>;
  #make: MemberFactory;
  #members = new Map<AgentName, MemberLike>();

  constructor(
    agents: AgentConfig[],
    workspace: string,
    opts: {
      factory?: MemberFactory;
      /** Every raw session update any member's agent sends, tagged with the agent's name */
      onUpdate?: (agent: AgentName, update: SessionUpdate) => void;
    } = {},
  ) {
    this.#agents = new Map(agents.map((a) => [a.name, a]));
    this.#make =
      opts.factory ??
      ((agent) =>
        new AcpMemberAdapter(
          new AcpMember(
            agent.name,
            wsUrlFor(agent.coding_agent) ?? "",
            workspace,
            { model: agent.model ?? undefined, effort: thinkingToEffort(agent.thinking) },
            {
              logTag: "software-factory-acp",
              onUpdate: (update) => opts.onUpdate?.(agent.name, update),
              guard: { origin: "software-factory", label: agent.name },
              mcpServers: toAcpMcpServers(agent.mcp_servers),
            },
          ),
        ));
  }

  /** The agent's member, creating (but not yet connecting) it on first use. */
  get(name: AgentName): MemberLike {
    let member = this.#members.get(name);
    if (!member) {
      const agent = this.#agents.get(name);
      if (!agent) throw new Error(`MemberPool: no agent "${name}" in this run's config`);
      member = this.#make(agent);
      this.#members.set(name, member);
    }
    return member;
  }

  /**
   * Closes and forgets one member, so the next `get` starts a fresh one: for a member whose
   * connection died mid-run.
   */
  reset(name: AgentName): void {
    this.#members.get(name)?.close();
    this.#members.delete(name);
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
