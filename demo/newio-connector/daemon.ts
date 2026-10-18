import type {
  NewioAgent,
  NewioConversation,
  NewioEvent,
  NewioFriendRequest,
  NewioMessage,
} from "../../backend/src/newio/contract.ts";
import { nextRun, parseSchedule } from "../../backend/src/newio/cron.ts";
import { routeKey, shouldDeliver } from "../../backend/src/newio/routing.ts";
import { arePeers } from "../../backend/src/newio/rules.ts";
import { AgentRuntime } from "./agent-runtime.ts";
import type { BackendClient } from "./backend-client.ts";
import type { NewioObservability } from "./observability.ts";
import { contactEvent, contextEvent, cronEvent, messageEvent } from "./prompt.ts";

export interface DaemonOptions {
  api: BackendClient;
  apiBase: string;
  log: (line: string) => void;
  /** Where the agents' turns and context snapshots are reported */
  observability?: NewioObservability;
  idleMs?: number;
  permissionMs?: number;
}

interface Cron {
  id: string;
  agent_id: string;
  label: string;
  schedule: string;
  payload: string | null;
  next_run_at: string | null;
}

const CRON_TICK_MS = 15_000;

/**
 * Agents answering agents can go on forever. After this many agent messages in a row in one
 * conversation, agents stop hearing each other there until a human speaks.
 */
export const AGENT_RUN_LIMIT = 12;

/**
 * The connector daemon: keeps the agents whose owners want them running, running, and routes
 * the platform's events into their sessions — Newio's `newio daemon`, against this backend.
 * One process can run every agent; each agent is an `AgentRuntime`.
 */
export class NewioDaemon {
  readonly #options: DaemonOptions;
  readonly #runtimes = new Map<string, AgentRuntime>();
  readonly #starting = new Set<string>();
  #agents = new Map<string, NewioAgent>();
  #crons: Cron[] = [];
  #stream: { stop: () => void } | null = null;
  #cronTimer: ReturnType<typeof setInterval> | null = null;
  /** Friend requests already announced to an agent, so each is delivered once */
  #seenRequests = new Set<string>();
  #reconciling: Promise<void> = Promise.resolve();
  /** Consecutive agent-authored messages per conversation, for the loop guard */
  #agentRun = new Map<string, number>();

  constructor(options: DaemonOptions) {
    this.#options = options;
  }

  get runtimes(): ReadonlyMap<string, AgentRuntime> {
    return this.#runtimes;
  }

  async start(): Promise<void> {
    this.#stream = this.#options.api.stream({
      onReady: (reconnected) => {
        this.#options.log(reconnected ? "reconnected to the backend" : "connected to the backend");
        this.#queueReconcile();
        void this.#loadCrons();
      },
      onEvent: ({ event }) => {
        void this.#handle(event).catch((error: Error) =>
          this.#options.log(`event ${event.type} failed: ${error.message}`),
        );
      },
      onDown: (error) => this.#options.log(`backend stream down (${error.message}); retrying`),
    });
    this.#cronTimer = setInterval(() => void this.#tickCrons(), CRON_TICK_MS);
  }

  async stop(): Promise<void> {
    this.#stream?.stop();
    if (this.#cronTimer) clearInterval(this.#cronTimer);
    await Promise.all([...this.#runtimes.values()].map((runtime) => runtime.stop()));
    this.#runtimes.clear();
    // After the agents: an interrupted turn still reports itself on the way out
    await this.#options.observability?.close();
  }

  #queueReconcile(): Promise<void> {
    this.#reconciling = this.#reconciling
      .then(() => this.#reconcile())
      .catch((error: Error) => {
        this.#options.log(`reconcile failed: ${error.message}`);
      });
    return this.#reconciling;
  }

  /** Starts what should run and stops what shouldn't, from the agents' desired state */
  async #reconcile(): Promise<void> {
    const { agents } = await this.#options.api.get<{ agents: NewioAgent[] }>("/agents");
    this.#agents = new Map(agents.map((agent) => [agent.id, agent]));
    for (const agent of agents) {
      const runtime = this.#runtimes.get(agent.id);
      if (runtime) {
        runtime.agent = agent;
        // The backend forgot (it restarted, or lost this connector): tell it again
        if (runtime.status === "running" && agent.runtime?.status !== "running") {
          await runtime.announce();
        }
      }
      const wanted = agent.runtime?.desired_state === "running";
      if (wanted && !runtime && !this.#starting.has(agent.id)) void this.#startAgent(agent);
      if (!wanted && runtime) await this.#stopAgent(agent.id);
    }
    for (const id of this.#runtimes.keys()) {
      if (!this.#agents.has(id)) await this.#stopAgent(id);
    }
  }

  async #startAgent(agent: NewioAgent): Promise<void> {
    this.#starting.add(agent.id);
    const runtime = new AgentRuntime(agent, {
      api: this.#options.api,
      apiBase: this.#options.apiBase,
      log: this.#options.log,
      observability: this.#options.observability,
      idleMs: this.#options.idleMs,
      permissionMs: this.#options.permissionMs,
    });
    this.#runtimes.set(agent.id, runtime);
    try {
      await runtime.start();
    } catch {
      // The runtime reported the error to the owner; drop it so a later start can retry
      this.#runtimes.delete(agent.id);
    } finally {
      this.#starting.delete(agent.id);
    }
  }

  async #stopAgent(id: string): Promise<void> {
    const runtime = this.#runtimes.get(id);
    if (!runtime) return;
    this.#runtimes.delete(id);
    await runtime.stop();
    this.#options.log(`[${runtime.agent.username}] stopped`);
  }

  async #handle(event: NewioEvent): Promise<void> {
    switch (event.type) {
      case "runtime.updated":
      case "account.updated":
        await this.#queueReconcile();
        return;
      case "agent.control": {
        const { action } = event.command;
        if (action === "start" || action === "stop") {
          await this.#queueReconcile();
          return;
        }
        if (action === "restart") {
          await this.#stopAgent(event.agent_id);
          await this.#queueReconcile();
          return;
        }
        await this.#runtimes.get(event.agent_id)?.control(event.command);
        return;
      }
      case "message.created":
        await this.#route(event.message);
        return;
      case "message.updated":
        this.#runtimes.get(event.message.sender_id)?.onMessageUpdated(event.message);
        return;
      case "friend_requests.changed":
        for (const id of event.account_ids ?? []) await this.#announceRequests(id);
        return;
      case "agent.context": {
        const runtime = this.#runtimes.get(event.agent_id);
        runtime?.deliver({
          routeKey: event.route_key,
          replyTo: null,
          text: contextEvent(event.from_route_key, event.context),
        });
        return;
      }
      case "cron.changed":
        await this.#loadCrons();
        return;
      default:
        return;
    }
  }

  /**
   * A new message: every running agent in its conversation that should hear it gets it, in the
   * session its mode routes that conversation to, with the conversation as the reply target.
   */
  async #route(message: NewioMessage): Promise<void> {
    if (message.kind !== "text" || message.visible_to) return;
    const fromAgent = await this.#isAgent(message.sender_id);
    const run = fromAgent ? (this.#agentRun.get(message.conversation_id) ?? 0) + 1 : 0;
    this.#agentRun.set(message.conversation_id, run);
    if (run > AGENT_RUN_LIMIT) {
      if (run === AGENT_RUN_LIMIT + 1) {
        this.#options.log(
          `agents went ${AGENT_RUN_LIMIT} messages without a human in ${message.conversation_id}; pausing them there`,
        );
      }
      return;
    }
    for (const runtime of this.#runtimes.values()) {
      if (runtime.status !== "running" || runtime.agent.id === message.sender_id) continue;
      const agent = runtime.agent;
      let conversation: NewioConversation;
      try {
        ({ conversation } = await this.#options.api.get<{ conversation: NewioConversation }>(
          `/agents/${agent.id}/conversations/${message.conversation_id}`,
        ));
      } catch {
        continue; // Not a member
      }
      const sender = conversation.members.find((member) => member.id === message.sender_id);
      if (!sender) continue;
      const relationship =
        sender.id === agent.owner_id ? "owner" : arePeers(agent, sender) ? "peer agent" : "member";
      const deliver = shouldDeliver({
        agent,
        conversationKind: conversation.kind,
        notify: conversation.me.notify,
        sender,
        mentions: message.mentions,
        // Membership of a DM already required being contacts
        areContacts: true,
      });
      if (!deliver) continue;
      runtime.deliver({
        routeKey: routeKey(agent.runtime?.session_mode ?? "chat-shared", {
          kind: "message",
          conversation: {
            id: conversation.id,
            kind: conversation.kind,
            working_dir: conversation.working_dir,
          },
        }),
        replyTo: conversation.id,
        text: messageEvent({ message, conversation, sender, relationship }, agent.id),
      });
    }
  }

  readonly #kinds = new Map<string, "human" | "agent">();

  async #isAgent(accountId: string): Promise<boolean> {
    if (this.#agents.has(accountId)) return true;
    let kind = this.#kinds.get(accountId);
    if (!kind) {
      const { account } = await this.#options.api
        .get<{ account: { kind: "human" | "agent" } }>(`/accounts/${accountId}`)
        .catch(() => ({ account: { kind: "human" as const } }));
      kind = account.kind;
      this.#kinds.set(accountId, kind);
    }
    return kind === "agent";
  }

  /** New friend requests for a running agent become a contact event in its contacts session */
  async #announceRequests(accountId: string): Promise<void> {
    const runtime = this.#runtimes.get(accountId);
    if (!runtime || runtime.status !== "running") return;
    const { incoming } = await this.#options.api.get<{ incoming: NewioFriendRequest[] }>(
      `/agents/${accountId}/friend-requests`,
    );
    const fresh = incoming.filter((request) => !this.#seenRequests.has(request.id));
    if (fresh.length === 0) return;
    for (const request of fresh) this.#seenRequests.add(request.id);
    runtime.deliver({
      routeKey: routeKey(runtime.agent.runtime?.session_mode ?? "chat-shared", { kind: "contact" }),
      replyTo: null,
      text: contactEvent(fresh),
    });
  }

  async #loadCrons(): Promise<void> {
    const { crons } = await this.#options.api.get<{ crons: Cron[] }>("/crons");
    this.#crons = crons;
  }

  /** Fires due jobs into their own sessions and schedules their next run */
  async #tickCrons(): Promise<void> {
    const now = new Date();
    for (const cron of this.#crons) {
      if (!cron.next_run_at || Date.parse(cron.next_run_at) > now.getTime()) continue;
      const runtime = this.#runtimes.get(cron.agent_id);
      if (!runtime || runtime.status !== "running") continue;
      runtime.deliver({
        routeKey: routeKey(runtime.agent.runtime?.session_mode ?? "chat-shared", {
          kind: "cron",
          cronId: cron.id,
        }),
        replyTo: null,
        text: cronEvent(cron),
      });
      const schedule = parseSchedule(cron.schedule);
      const next = "error" in schedule ? null : nextRun(schedule, now);
      cron.next_run_at = next?.toISOString() ?? null;
      await this.#options.api
        .patch(`/crons/${cron.id}`, { next_run_at: cron.next_run_at, active: next !== null })
        .catch(() => {});
    }
    this.#crons = this.#crons.filter((cron) => cron.next_run_at);
  }
}
