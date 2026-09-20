import {
  ClientSideConnection,
  PROTOCOL_VERSION,
  type PromptResponse,
  type SessionConfigOption,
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
  #connection: ClientSideConnection | undefined;
  #sessionId: string | undefined;
  #reply: MemberReply | undefined;
  #onText: ((text: string) => void) | undefined;
  #onToolCall: ((title: string) => void) | undefined;

  constructor(id: string, wsUrl: string, workspace: string, preferences: MemberPreferences = {}) {
    this.id = id;
    this.wsUrl = wsUrl;
    this.workspace = workspace;
    this.preferences = preferences;
  }

  get connected(): boolean {
    return this.#sessionId !== undefined;
  }

  async #connect(): Promise<{ connection: ClientSideConnection; sessionId: string }> {
    if (this.#connection && this.#sessionId) {
      return { connection: this.#connection, sessionId: this.#sessionId };
    }
    const stream = createWebSocketStream(this.wsUrl, { WebSocket });
    const connection = new ClientSideConnection(
      () => ({
        sessionUpdate: async ({ update }) => {
          if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
            if (this.#reply) this.#reply.text += update.content.text;
            this.#onText?.(update.content.text);
          } else if (update.sessionUpdate === "tool_call" && update.title) {
            this.#reply?.toolCalls.push(update.title);
            this.#onToolCall?.(update.title);
          }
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
    const session = await connection.newSession({ cwd: this.workspace, mcpServers: [] });
    const { sessionId } = session;
    await this.#applyPreferences(connection, sessionId, session.configOptions);
    this.#connection = connection;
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
      await apply(modelChange(options, model));
      await apply(effortChange(options, effort));
      const now = currentValues(options);
      console.error(
        `[teams-acp] ${this.id}: model=${now.model ?? "default"} effort=${now.effort ?? "default"}`,
      );
      for (const [name, want, got] of [
        ["model", model, now.model],
        ["effort", effort, now.effort],
      ] as const) {
        if (want && !got?.toLowerCase().includes(want.toLowerCase())) {
          console.error(
            `[teams-acp] ${this.id}: wanted ${name} "${want}", agent stayed on "${got ?? "default"}"`,
          );
        }
      }
    } catch (error) {
      // A member that can't be configured still runs, on its agent's defaults
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[teams-acp] ${this.id}: could not set model/effort (${message})`);
    }
  }

  /** Sends one task and waits for the member's answer, reporting its work as it arrives. */
  async ask(
    task: string,
    onText?: (text: string) => void,
    onToolCall?: (title: string) => void,
  ): Promise<MemberReply> {
    const { connection, sessionId } = await this.#connect();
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
    }
  }

  async cancel(): Promise<void> {
    if (this.#connection && this.#sessionId) {
      await this.#connection.cancel({ sessionId: this.#sessionId });
    }
  }

  close(): void {
    this.#connection = undefined;
    this.#sessionId = undefined;
  }
}
