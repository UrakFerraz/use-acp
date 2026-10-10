#!/usr/bin/env node
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import {
  type Agent,
  AgentSideConnection,
  type McpServer,
  ndJsonStream,
  PROTOCOL_VERSION,
  type SessionConfigOption,
} from "@agentclientprotocol/sdk";

/**
 * A scripted ACP agent for trying Newio end to end without a model (and without spending
 * tokens): register an agent, set its runtime to "Custom" with the command
 * `node demo/newio-connector/scripted-agent.ts`, and start it. It behaves like a tiny real
 * agent — it launches the MCP servers it's given (Newio's built-in one included), calls tools
 * through them, thinks, asks for permission — but every answer is canned:
 *
 *   startup event          -> greets
 *   "contacts"             -> calls mcp__newio__list_contacts and lists them
 *   "permission"           -> asks to run a tool and reports the answer
 *   "think"                -> streams a thought first
 *   "remember <fact>"      -> saves it with add_memory (when memory is on)
 *   "work session <title>" -> creates a Work Session and briefs its session with share_context
 *   anything else          -> echoes it back
 */

class McpClient {
  readonly #child: ChildProcess;
  readonly #pending = new Map<
    number,
    (value: { result?: unknown; error?: { message: string } }) => void
  >();
  #next = 1;

  constructor(server: Extract<McpServer, { command: string }>) {
    this.#child = spawn(server.command, server.args, {
      env: { ...process.env, ...Object.fromEntries(server.env.map((e) => [e.name, e.value])) },
      stdio: ["pipe", "pipe", "inherit"],
    });
    createInterface({ input: this.#child.stdout as NodeJS.ReadableStream }).on("line", (line) => {
      const message = JSON.parse(line) as {
        id: number;
        result?: unknown;
        error?: { message: string };
      };
      this.#pending.get(message.id)?.(message);
      this.#pending.delete(message.id);
    });
  }

  call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.#next++;
    this.#child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise((resolve, reject) => {
      this.#pending.set(id, (reply) =>
        reply.error ? reject(new Error(reply.error.message)) : resolve(reply.result),
      );
    });
  }

  async tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const result = (await this.call("tools/call", { name, arguments: args })) as {
      content: Array<{ text: string }>;
    };
    return result.content.map((c) => c.text).join("\n");
  }

  close(): void {
    this.#child.kill();
  }
}

interface ScriptedSession {
  mcp: McpClient | null;
  model: string;
  turns: number;
}

const sessions = new Map<string, ScriptedSession>();
let counter = 0;

function modelOption(current: string): SessionConfigOption {
  return {
    type: "select",
    id: "model",
    name: "Model",
    category: "model",
    currentValue: current,
    options: [
      { value: "scripted-fast", name: "Scripted Fast" },
      { value: "scripted-smart", name: "Scripted Smart" },
    ],
  };
}

const MODES = {
  currentModeId: "default",
  availableModes: [
    { id: "default", name: "Default" },
    { id: "plan", name: "Plan" },
  ],
};

let connection: AgentSideConnection;

const agent: Agent = {
  initialize: async () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: { loadSession: false, sessionCapabilities: { close: {} } },
    agentInfo: { name: "newio-scripted-agent", version: "0.1.0" },
  }),
  authenticate: async () => ({}),
  newSession: async ({ mcpServers }) => {
    const sessionId = `scripted-${process.pid}-${++counter}`;
    const newio = mcpServers.find((server) => server.name === "newio" && "command" in server);
    let mcp: McpClient | null = null;
    if (newio && "command" in newio) {
      mcp = new McpClient(newio);
      await mcp.call("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "scripted-agent", version: "0.1.0" },
      });
    }
    sessions.set(sessionId, { mcp, model: "scripted-fast", turns: 0 });
    return { sessionId, configOptions: [modelOption("scripted-fast")], modes: MODES };
  },
  setSessionConfigOption: async ({ sessionId, value }) => {
    const session = sessions.get(sessionId);
    if (session) session.model = String(value);
    return { configOptions: [modelOption(String(value))] };
  },
  setSessionMode: async () => ({}),
  closeSession: async ({ sessionId }) => {
    sessions.get(sessionId)?.mcp?.close();
    sessions.delete(sessionId);
    return {};
  },
  cancel: async () => {},
  prompt: async ({ sessionId, prompt }) => {
    const session = sessions.get(sessionId);
    const text = prompt.map((block) => (block.type === "text" ? block.text : "")).join("\n");
    const say = (chunk: string) =>
      connection.sessionUpdate({
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
      });
    if (session) session.turns += 1;
    // The last event's body: what follows its header lines
    const events = text.split("<newio_event").slice(1);
    const last = events.at(-1) ?? text;
    const body = last.split("\n\n").slice(1).join("\n\n").replace("</newio_event>", "").trim();

    if (/think/i.test(body)) {
      await connection.sessionUpdate({
        sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "The user wants me to think out loud first." },
        },
      });
    }

    if (last.includes('event="startup"')) {
      await say(`Hi! I'm online and ready to help (${session?.model ?? "scripted"}).`);
    } else if (last.includes('type="context"') && session?.mcp) {
      // A briefed spoke posts into its own Work Session; the hub just absorbs what comes back
      const briefing = /Briefing for "(.+?)"/.exec(last)?.[1];
      if (briefing) {
        await session.mcp
          .tool("send_message", { text: `On it — picking up "${briefing}".` })
          .catch(() => {});
      }
      await say("");
    } else if (/contacts/i.test(body) && session?.mcp) {
      await connection.sessionUpdate({
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: `t${session.turns}`,
          title: "mcp__newio__list_contacts",
          status: "in_progress",
        },
      });
      const result = await session.mcp.tool("list_contacts");
      await connection.sessionUpdate({
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: `t${session.turns}`,
          status: "completed",
        },
      });
      const names = (JSON.parse(result) as Array<{ username: string }>).map(
        (c) => `@${c.username}`,
      );
      await say(`My contacts: ${names.join(", ") || "nobody yet"}.`);
    } else if (/permission/i.test(body)) {
      const answer = await connection.requestPermission({
        sessionId,
        toolCall: {
          toolCallId: `p${session?.turns ?? 0}`,
          title: "Run `rm -rf build/`",
          kind: "execute",
        },
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      });
      const allowed = answer.outcome.outcome === "selected" && answer.outcome.optionId === "allow";
      await say(
        allowed ? "Allowed — cleaned the build folder." : "Not allowed, so I left it alone.",
      );
    } else if (/^.*\bremember\b/i.test(body) && session?.mcp) {
      // Long-term memory, through the built-in tools; says why when memory is off
      const fact = body.replace(/^.*?\bremember(?:\s+that)?\s*/i, "").trim() || body;
      try {
        await session.mcp.tool("add_memory", { text: fact });
        await say(`Noted. I'll remember: ${fact}`);
      } catch (error) {
        await say(`I couldn't save that: ${(error as Error).message}`);
      }
    } else if (/\bgroup with\b/i.test(body) && session?.mcp) {
      // Convenes the people and agents named after "group with"; a coordinator may add agents
      const usernames = [...body.replace(/^.*?\bgroup with\b/i, "").matchAll(/@(\w+)/g)].map(
        (match) => match[1],
      );
      const names = usernames.map((name) => `@${name}`);
      try {
        const created = JSON.parse(
          await session.mcp.tool("create_group", {
            title: `Group with ${names.join(", ")}`,
            usernames,
          }),
        ) as { conversationId: string };
        await session.mcp
          .tool("send_message", {
            conversationId: created.conversationId,
            text: `${names.join(" ")} welcome — I set this group up.`,
          })
          .catch(() => {});
        await say(`Started a group with ${names.join(", ")}.`);
      } catch (error) {
        await say(`I couldn't start it: ${(error as Error).message}`);
      }
    } else if (/work session/i.test(body) && session?.mcp) {
      // Turns a discussion into execution: a Work Session, briefed with share_context
      const title = body.replace(/^.*?work session(?:\s+for)?\s*/i, "").trim() || "New work";
      try {
        const created = JSON.parse(
          await session.mcp.tool("create_work_session", { title, usernames: [] }),
        ) as { conversationId: string };
        await session.mcp.tool("share_context", {
          conversationId: created.conversationId,
          context: `Briefing for "${title}": asked for in another conversation; post a first status update.`,
        });
        await say(`Started a Work Session: ${title}`);
      } catch (error) {
        await say(`I couldn't start it: ${(error as Error).message}`);
      }
    } else if (text.includes('event="rotate"')) {
      await say(`Handoff: ${session?.turns ?? 0} turns so far, nothing in flight.`);
    } else {
      await say(`You said: ${body || "(nothing)"}`);
    }

    await connection.sessionUpdate({
      sessionId,
      update: { sessionUpdate: "usage_update", used: 1200 * (session?.turns ?? 1), size: 200_000 },
    });
    return { stopReason: "end_turn" };
  },
};

connection = new AgentSideConnection(
  () => agent,
  ndJsonStream(
    Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  ),
);
