/**
 * ACP agent that fronts a team of other ACP agents.
 *
 *   npx -y stdio-to-ws "node demo/teams-acp/index.ts --workspace $PWD" --port 3008
 *
 * A LangChain deep agent is the supervisor. It delegates to the running ACP agents
 * (OpenCode, Claude Code, Antigravity), several at a time when the tasks are independent,
 * and every answer is filed in one shared notes directory the whole team reads.
 *
 * The team is chosen with the "team" session config option. DeepAgentsServer's own
 * multi-agent routing can't be used for this: it reads the agent name from
 * `configOptions` on session/new, which the ACP schema strips before it arrives.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Readable, Writable } from "node:stream";
import {
  type Agent,
  AgentSideConnection,
  type CancelNotification,
  type InitializeResponse,
  type NewSessionRequest,
  type NewSessionResponse,
  ndJsonStream,
  PROTOCOL_VERSION,
  type PromptRequest,
  type PromptResponse,
  RequestError,
  type SessionUpdate,
  type SetSessionConfigOptionRequest,
  type SetSessionConfigOptionResponse,
} from "@agentclientprotocol/sdk";
import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import { Team } from "./agent.ts";
import {
  TEAM_CONFIG_ID,
  TEAMS,
  type TeamSpec,
  teamById,
  teamConfigOptions,
  toolCallTitle,
  toolOutputText,
} from "./teams.ts";

interface Session {
  id: string;
  workspace: string;
  // Kept across team changes, so a new team inherits the notes
  notesDir: string;
  team: TeamSpec;
  runner: Team;
  messages: BaseMessage[];
  abort: AbortController | undefined;
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function promptText(prompt: PromptRequest["prompt"]): string {
  return prompt
    .flatMap((block) => {
      if (block.type === "text") return [block.text];
      if (block.type === "resource_link") return [`@${block.uri}`];
      if (block.type === "resource" && "text" in block.resource) {
        return [`<file uri="${block.resource.uri}">\n${block.resource.text}\n</file>`];
      }
      return [];
    })
    .join("\n\n");
}

// Tool results also arrive on the message stream; only the assistant's own words are shown
function isAssistant(message: BaseMessage): boolean {
  const type = message.getType?.();
  return type === "ai";
}

/** The text of an assistant message, whether the model sent a string or content blocks. */
function messageText(message: BaseMessage | undefined): string {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      typeof part === "object" && part && "text" in part && typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join("");
}

class TeamsAgent implements Agent {
  #connection: AgentSideConnection;
  #sessions = new Map<string, Session>();
  #workspace = argValue("--workspace");

  constructor(connection: AgentSideConnection) {
    this.#connection = connection;
  }

  async initialize(): Promise<InitializeResponse> {
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: { image: false, audio: false, embeddedContext: true },
      },
      agentInfo: { name: "teams-acp", title: "Agents Teams", version: "0.1.0" },
      authMethods: [],
    };
  }

  async authenticate(): Promise<void> {}

  async newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
    const workspace = resolve(
      this.#workspace && existsSync(this.#workspace) ? this.#workspace : params.cwd,
    );
    const id = randomUUID();
    const session: Session = {
      id,
      workspace,
      notesDir: join(workspace, ".teams", id),
      team: TEAMS[0],
      // Built here so a missing supervisor model is reported now, not mid-turn
      runner: this.#createRunner(id, TEAMS[0], workspace, join(workspace, ".teams", id)),
      messages: [],
      abort: undefined,
    };
    this.#sessions.set(id, session);
    return { sessionId: id, configOptions: teamConfigOptions(session.team.id) };
  }

  async setSessionConfigOption(
    params: SetSessionConfigOptionRequest,
  ): Promise<SetSessionConfigOptionResponse> {
    const session = this.#session(params.sessionId);
    if (params.configId !== TEAM_CONFIG_ID || typeof params.value !== "string") {
      throw RequestError.invalidParams(params);
    }
    const team = teamById(params.value);
    if (!team) throw RequestError.invalidParams(params, `Unknown team ${params.value}`);
    if (team.id !== session.team.id) {
      session.runner.close();
      session.team = team;
      // Same notes directory: the new team picks up where the last one left off
      session.runner = this.#createRunner(session.id, team, session.workspace, session.notesDir);
      await this.#notify(session, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `\n_Team switched to ${team.name}._\n` },
      });
    }
    return { configOptions: teamConfigOptions(session.team.id) };
  }

  async prompt(params: PromptRequest): Promise<PromptResponse> {
    const session = this.#session(params.sessionId);
    if (session.abort) throw RequestError.invalidRequest(undefined, "A prompt is already running");
    const abort = new AbortController();
    session.abort = abort;
    session.messages.push(new HumanMessage(promptText(params.prompt)));

    // Keep updates in order, and flush them before the prompt returns
    let updates = Promise.resolve();
    let streamedText = false;
    const notify = (update: SessionUpdate) => {
      if (update.sessionUpdate === "agent_message_chunk") streamedText = true;
      updates = updates.then(() => this.#notify(session, update));
    };
    try {
      // The state after each step. Token streaming ("messages" mode) is not an option:
      // deepagents' patchToolCallsMiddleware rejects a streamed model result, so the
      // supervisor's text is forwarded per step instead, as each message completes.
      const stream = await session.runner.agent.stream(
        { messages: session.messages },
        {
          signal: abort.signal,
          callbacks: [this.#streamCallbacks(notify)],
          recursionLimit: 100,
          streamMode: "values",
        },
      );
      let sent = session.messages.length;
      for await (const value of stream as AsyncIterable<{ messages?: BaseMessage[] }>) {
        const messages = value.messages;
        if (!messages) continue;
        session.messages = messages;
        for (const message of messages.slice(sent)) {
          const text = isAssistant(message) ? messageText(message) : "";
          if (text) {
            notify({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: `${text}\n` },
            });
          }
        }
        sent = messages.length;
      }
      // A single-shot answer that never appeared in a streamed step still owes the user a reply
      if (!streamedText) {
        const text = messageText(session.messages.at(-1));
        if (text) notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
      }
      await updates;
      return { stopReason: "end_turn" };
    } catch (error) {
      await updates;
      if (abort.signal.aborted) return { stopReason: "cancelled" };
      const message = error instanceof Error ? error.message : String(error);
      throw RequestError.internalError({ message });
    } finally {
      session.abort = undefined;
    }
  }

  async cancel(params: CancelNotification): Promise<void> {
    const session = this.#sessions.get(params.sessionId);
    if (!session?.abort) return;
    session.abort.abort();
    await session.runner.cancel();
  }

  /** Streams the supervisor's own thinking and note keeping. */
  #streamCallbacks(notify: (update: SessionUpdate) => void) {
    const toolCallIds = new Map<string, string>();
    return {
      handleLLMNewToken: (token: string) => {
        if (token)
          notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: token } });
      },
      handleToolStart: (
        tool: { name?: string },
        input: string,
        runId: string,
        _parentRunId?: string,
        _tags?: string[],
        _metadata?: Record<string, unknown>,
        name?: string,
      ) => {
        const toolName = name ?? tool?.name ?? "tool";
        // Member delegations are reported by the team itself, with the member's name
        if (toolName.startsWith("ask_")) return;
        const id = `${runId}`;
        toolCallIds.set(runId, id);
        notify({
          sessionUpdate: "tool_call",
          toolCallId: id,
          title: toolCallTitle(toolName, input),
          kind: "other",
          status: "in_progress",
        });
      },
      handleToolEnd: (output: unknown, runId: string) => {
        const id = toolCallIds.get(runId);
        if (!id) return;
        toolCallIds.delete(runId);
        const text = toolOutputText(output);
        notify({
          sessionUpdate: "tool_call_update",
          toolCallId: id,
          status: "completed",
          content: text
            ? [{ type: "content", content: { type: "text", text: text.slice(0, 2000) } }]
            : undefined,
        });
      },
    };
  }

  #createRunner(sessionId: string, team: TeamSpec, workspace: string, notesDir: string): Team {
    const callIds = new Map<string, string>();
    return new Team(team, workspace, notesDir, {
      onMemberStart: (member, task) => {
        const id = `${sessionId}:${member.id}:${callIds.size + 1}`;
        callIds.set(member.id, id);
        void this.#notifyById(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: id,
          title: `${member.name}: ${task.slice(0, 120)}`,
          kind: "think",
          status: "in_progress",
          rawInput: { task },
        });
      },
      onMemberFailed: (member, message, note) => {
        const id = callIds.get(member.id);
        if (!id) return;
        callIds.delete(member.id);
        void this.#notifyById(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId: id,
          status: "failed",
          content: [
            {
              type: "content",
              content: { type: "text", text: `${message}\n\n_filed in ${note}_` },
            },
          ],
        });
      },
      onMemberDone: (member, reply, note) => {
        const id = callIds.get(member.id);
        if (!id) return;
        callIds.delete(member.id);
        void this.#notifyById(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId: id,
          status: "completed",
          content: [
            {
              type: "content",
              content: {
                type: "text",
                text: `${reply.trim() || "(no answer)"}\n\n_filed in ${note}_`,
              },
            },
          ],
        });
      },
    });
  }

  #session(sessionId: string): Session {
    const session = this.#sessions.get(sessionId);
    if (!session) throw RequestError.resourceNotFound(sessionId);
    return session;
  }

  #notify(session: Session, update: SessionUpdate) {
    return this.#connection.sessionUpdate({ sessionId: session.id, update });
  }

  #notifyById(sessionId: string, update: SessionUpdate) {
    return this.#connection.sessionUpdate({ sessionId, update }).catch(() => {});
  }

  shutdown() {
    for (const session of this.#sessions.values()) {
      session.abort?.abort();
      session.runner.close();
    }
  }
}

const input = Writable.toWeb(process.stdout);
const output = Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;
let agent: TeamsAgent | undefined;
const connection = new AgentSideConnection(
  (conn) => {
    agent = new TeamsAgent(conn);
    return agent;
  },
  ndJsonStream(input, output),
);
void connection.closed.then(() => agent?.shutdown());
