import {
  ClientSideConnection,
  PROTOCOL_VERSION,
  type PromptResponse,
} from "@agentclientprotocol/sdk";
import { createWebSocketStream } from "@agentclientprotocol/sdk/experimental/ws-client";

/** What a member reported for one delegated task. */
export interface MemberReply {
  text: string;
  toolCalls: string[];
  stopReason: PromptResponse["stopReason"];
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
  #connection: ClientSideConnection | undefined;
  #sessionId: string | undefined;
  #reply: MemberReply | undefined;
  #onText: ((text: string) => void) | undefined;

  constructor(id: string, wsUrl: string, workspace: string) {
    this.id = id;
    this.wsUrl = wsUrl;
    this.workspace = workspace;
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
    const { sessionId } = await connection.newSession({ cwd: this.workspace, mcpServers: [] });
    this.#connection = connection;
    this.#sessionId = sessionId;
    return { connection, sessionId };
  }

  /** Sends one task and waits for the member's answer. */
  async ask(task: string, onText?: (text: string) => void): Promise<MemberReply> {
    const { connection, sessionId } = await this.#connect();
    const reply: MemberReply = { text: "", toolCalls: [], stopReason: "end_turn" };
    this.#reply = reply;
    this.#onText = onText;
    try {
      const response = await connection.prompt({
        sessionId,
        prompt: [{ type: "text", text: task }],
      });
      reply.stopReason = response.stopReason;
      return reply;
    } finally {
      this.#reply = undefined;
      this.#onText = undefined;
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
