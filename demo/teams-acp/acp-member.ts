import {
  ClientSideConnection,
  type McpServer,
  PROTOCOL_VERSION,
  type PromptResponse,
  type SessionConfigOption,
  type SessionUpdate,
  type Stream,
  type Usage,
} from "@agentclientprotocol/sdk";
import { createWebSocketStream } from "@agentclientprotocol/sdk/experimental/ws-client";
import { type ConfigChange, currentValues, effortChange, modelChange } from "./session-config.ts";

/** What a member wants its agent set to, matched against whatever that agent offers. */
export interface MemberPreferences {
  model?: string;
  effort?: string;
}

/** What a member reported for one delegated task. */
export interface MemberReply {
  text: string;
  toolCalls: string[];
  stopReason: PromptResponse["stopReason"];
  /** The member's own token usage, when its agent reports any. opencode never does. */
  usage?: Usage;
  /** How long the member took, measured here — every agent has this, tokens or not. */
  durationMs: number;
}

/** Options that customize one AcpMember instance's logging and raw update visibility. */
export interface AcpMemberOptions {
  /** Replaces the hardcoded "[teams-acp]" prefix on this member's console diagnostics. */
  logTag?: string;
  /** Called with every raw session update the member's agent sends, in addition to ask()'s own hooks. */
  onUpdate?: (update: SessionUpdate) => void;
  /**
   * Asks the member's hub to guard the processes its agent starts (demo/hub/guardian): who the
   * member works for, and the name it is listed under.
   */
  guard?: MemberGuard;
  /**
   * MCP servers the member's session gets (`newSession.mcpServers`). None by default: teams,
   * the kanban worker and the chooser never pass any.
   */
  mcpServers?: McpServer[];
}

export interface MemberGuard {
  origin: "software-factory" | "agents-teams";
  label: string;
}

/** The hub URL with the guard tag the hub reads (demo/hub/args.ts `guardFromUrl`). */
export function guardedUrl(wsUrl: string, guard: MemberGuard | undefined): string {
  if (!guard || !wsUrl) return wsUrl;
  const url = new URL(wsUrl);
  url.searchParams.set("guard", guard.origin);
  url.searchParams.set("label", guard.label);
  return url.toString();
}

/**
 * An ACP client for one running agent (opencode, claude, agy), which LangChain has no
 * equivalent of: deepagents-acp only serves ACP, it never connects to it.
 *
 * The connection and its session are opened on first use and kept, so the member keeps its
 * own context across the tasks a team sends it.
 */
export class AcpMember {
  readonly id: string;
  readonly wsUrl: string;
  readonly workspace: string;
  readonly preferences: MemberPreferences;
  #logTag: string;
  #onUpdate: ((update: SessionUpdate) => void) | undefined;
  #guard: MemberGuard | undefined;
  #mcpServers: McpServer[];
  #connection: ClientSideConnection | undefined;
  #stream: Stream | undefined;
  #sessionId: string | undefined;
  #reply: MemberReply | undefined;
  #onText: ((text: string) => void) | undefined;
  #onToolCall: ((title: string) => void) | undefined;
  #lastContext: { used: number; size: number } | undefined;
  #lastCost: { amount: number; currency: string } | undefined;
  #running: { model?: string; effort?: string } = {};
  #inFlight = false;

  constructor(
    id: string,
    wsUrl: string,
    workspace: string,
    preferences: MemberPreferences = {},
    options: AcpMemberOptions = {},
  ) {
    this.id = id;
    this.wsUrl = wsUrl;
    this.workspace = workspace;
    this.preferences = preferences;
    this.#logTag = options.logTag ?? "acp-member";
    this.#onUpdate = options.onUpdate;
    this.#guard = options.guard;
    this.#mcpServers = options.mcpServers ?? [];
  }

  get connected(): boolean {
    return this.#sessionId !== undefined;
  }

  get sessionId(): string | undefined {
    return this.#sessionId;
  }

  /** The last context-window occupancy this member's agent reported, if it ever sent one. */
  get lastContext(): { used: number; size: number } | undefined {
    return this.#lastContext;
  }

  /**
   * The session's cumulative cost, as its agent last reported it (usage_update.cost), if ever.
   * A running total: one turn's cost is the difference across it.
   */
  get lastCost(): number | undefined {
    return this.#lastCost?.amount;
  }

  /** The currency of `lastCost`, as the agent reported it. */
  get lastCostCurrency(): string | undefined {
    return this.#lastCost?.currency;
  }

  /**
   * The model and effort the agent said it runs on once the preferences were applied, which is
   * not always what was asked for. Empty until connected, or when the agent offers neither.
   */
  get running(): { model?: string; effort?: string } {
    return this.#running;
  }

  async #connect(): Promise<{ connection: ClientSideConnection; sessionId: string }> {
    if (this.#connection && this.#sessionId) {
      return { connection: this.#connection, sessionId: this.#sessionId };
    }
    const stream = createWebSocketStream(guardedUrl(this.wsUrl, this.#guard), { WebSocket });
    const connection = new ClientSideConnection(
      () => ({
        sessionUpdate: async ({ update }) => {
          if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
            if (this.#reply) this.#reply.text += update.content.text;
            this.#onText?.(update.content.text);
          } else if (update.sessionUpdate === "tool_call" && update.title) {
            this.#reply?.toolCalls.push(update.title);
            this.#onToolCall?.(update.title);
          } else if (update.sessionUpdate === "usage_update") {
            this.#lastContext = { used: update.used, size: update.size };
            if (typeof update.cost?.amount === "number") {
              this.#lastCost = { amount: update.cost.amount, currency: update.cost.currency };
            }
          }
          this.#onUpdate?.(update);
        },
        // A member runs unattended: the team, not the member, is what the user approves
        requestPermission: async ({ options }) => {
          const allow =
            options.find((o) => o.kind === "allow_always") ??
            options.find((o) => o.kind === "allow_once") ??
            options[0];
          return allow
            ? { outcome: { outcome: "selected" as const, optionId: allow.optionId } }
            : { outcome: { outcome: "cancelled" as const } };
        },
      }),
      stream,
    );
    await connection.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
    });
    const session = await connection.newSession({
      cwd: this.workspace,
      mcpServers: this.#mcpServers,
    });
    const { sessionId } = session;
    await this.#applyPreferences(connection, sessionId, session.configOptions);
    this.#connection = connection;
    this.#stream = stream;
    this.#sessionId = sessionId;
    return { connection, sessionId };
  }

  /**
   * Puts the member's agent on the model and effort it asked for, before any task runs.
   * Claude Code derives its effort option from the current model, so the model goes first
   * and the effort is read from the options that come back.
   */
  async #applyPreferences(
    connection: ClientSideConnection,
    sessionId: string,
    initial: SessionConfigOption[] | null | undefined,
  ): Promise<void> {
    const { model, effort } = this.preferences;
    this.#running = currentValues(initial);
    if (!model && !effort) return;

    let options = initial;
    // Undefined means the agent already runs it, or never offered it: either way, nothing to send
    const apply = async (next: ConfigChange | undefined) => {
      if (!next) return;
      const response = await connection.setSessionConfigOption({
        sessionId,
        configId: next.configId,
        value: next.value,
      });
      options = response.configOptions;
    };

    try {
      await apply(modelChange(options, model, effort));
      await apply(effortChange(options, effort));
      const now = currentValues(options);
      this.#running = now;
      console.error(
        `[${this.#logTag}] ${this.id}: model=${now.model ?? "default"} effort=${now.effort ?? "default"}`,
      );
      for (const [name, want, got] of [
        ["model", model, now.model],
        ["effort", effort, now.effort],
      ] as const) {
        if (want && !got?.toLowerCase().includes(want.toLowerCase())) {
          console.error(
            `[${this.#logTag}] ${this.id}: wanted ${name} "${want}", agent stayed on "${got ?? "default"}"`,
          );
        }
      }
    } catch (error) {
      // A member that can't be configured still runs, on its agent's defaults
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[${this.#logTag}] ${this.id}: could not set model/effort (${message})`);
    }
  }

  /** Sends one task and waits for the member's answer, reporting its work as it arrives. */
  async ask(
    task: string,
    onText?: (text: string) => void,
    onToolCall?: (title: string) => void,
  ): Promise<MemberReply> {
    if (this.#inFlight) {
      throw new Error(`AcpMember ${this.id}: ask() called while a previous call is still running`);
    }
    this.#inFlight = true;
    let connection: ClientSideConnection;
    let sessionId: string;
    try {
      ({ connection, sessionId } = await this.#connect());
    } catch (error) {
      // A failed connect is not a call in flight: the next ask() may try again
      this.#inFlight = false;
      throw error;
    }
    const reply: MemberReply = { text: "", toolCalls: [], stopReason: "end_turn", durationMs: 0 };
    this.#reply = reply;
    this.#onText = onText;
    this.#onToolCall = onToolCall;
    const started = Date.now();
    try {
      const response = await connection.prompt({
        sessionId,
        prompt: [{ type: "text", text: task }],
      });
      reply.stopReason = response.stopReason;
      // The member's tokens were being dropped: only stopReason was read off the response
      if (response.usage) reply.usage = response.usage;
      return reply;
    } finally {
      reply.durationMs = Date.now() - started;
      this.#reply = undefined;
      this.#onText = undefined;
      this.#onToolCall = undefined;
      this.#inFlight = false;
    }
  }

  async cancel(): Promise<void> {
    if (this.#connection && this.#sessionId) {
      await this.#connection.cancel({ sessionId: this.#sessionId });
    }
  }

  /**
   * Actually closes the underlying stream, so the bridge process backing this (it names no client, so the hub treats it as ephemeral)
   * member's agent exits instead of lingering as an orphan. Dropping the ClientSideConnection
   * reference alone (the old behavior) left the websocket open with nothing reading it.
   */
  close(): void {
    try {
      this.#stream?.writable.close().catch(() => {});
    } catch {
      // Already closed/errored; nothing more to do
    }
    try {
      void this.#stream?.readable.cancel().catch(() => {});
    } catch {
      // Already closed/errored; nothing more to do
    }
    this.#stream = undefined;
    this.#connection = undefined;
    this.#sessionId = undefined;
  }
}
