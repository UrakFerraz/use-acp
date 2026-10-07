import {
  type Agent,
  AgentSideConnection,
  type AnyMessage,
  PROTOCOL_VERSION,
  type SessionConfigOption,
  type Stream,
} from "@agentclientprotocol/sdk";
import { afterEach, describe, expect, test, vi } from "vitest";
import type {
  NewioAgent,
  NewioConversation,
  NewioMessage,
} from "../../backend/src/newio/contract.ts";
import { AgentRuntime } from "./agent-runtime.ts";
import type { BackendClient } from "./backend-client.ts";
import type { NewioObservability, NewioSnapshot, NewioTurn } from "./observability.ts";

const OWNER = "owner-1";

const agentAccount: NewioAgent = {
  id: "agent-1",
  kind: "agent",
  username: "agent_alex",
  display_name: "Alex Claude (Coder)",
  bio: "",
  role: "",
  avatar_url: null,
  owner_id: OWNER,
  created_at: "2026-06-22T00:00:00.000Z",
  public_profile: true,
  require_friend_approval: false,
  dm_allowlist: "owner_and_agents",
  memory_enabled: false,
  runtime: {
    type: "claude-code",
    command: null,
    args: [],
    cwd: "/tmp",
    session_mode: "chat-shared",
    env: {},
    desired_state: "running",
    status: "stopped",
    detail: null,
    agent_info: null,
    updated_at: "",
  },
};

function conversation(
  id: string,
  overrides: Partial<NewioConversation["me"]> = {},
): NewioConversation {
  return {
    id,
    kind: "dm",
    title: null,
    owner_id: OWNER,
    created_at: "",
    last_message_at: "",
    members: [
      {
        ...agentAccount,
        id: OWNER,
        kind: "human",
        username: "nan",
        display_name: "Nan",
        owner_id: null,
        role: "member",
        can_send: true,
        notify: "all",
        show_thoughts: false,
        show_tool_calls: false,
      },
      {
        ...agentAccount,
        role: "member",
        can_send: true,
        notify: "all",
        show_thoughts: false,
        show_tool_calls: false,
      },
    ],
    me: {
      role: "member",
      can_send: true,
      notify: "all",
      show_thoughts: false,
      show_tool_calls: false,
      pinned: false,
      muted: false,
      last_read_cursor: 0,
      ...overrides,
    },
    last_message: null,
    unread: 0,
  };
}

/** A backend stand-in that answers the daemon routes and records what was posted */
function fakeApi(options: { showToolCalls?: boolean } = {}) {
  const posted: Array<{
    conversation_id: string;
    kind: string;
    body: string;
    visible_to: string | null;
    meta: Record<string, unknown>;
    id: string;
  }> = [];
  const patched: Array<{ route: string; body: unknown }> = [];
  const calls: string[] = [];
  const api = {
    get: async (route: string) => {
      calls.push(`GET ${route}`);
      if (route.endsWith("/sessions")) return { sessions: [] };
      if (route.endsWith("/context")) return { owner: null, memory: null };
      const match = /\/conversations\/(.+)$/.exec(route);
      if (match?.[1])
        return {
          conversation: conversation(match[1], { show_tool_calls: !!options.showToolCalls }),
        };
      throw new Error(`unexpected GET ${route}`);
    },
    post: async (route: string, body: Record<string, unknown> = {}) => {
      calls.push(`POST ${route}`);
      if (route.endsWith("/token")) return { token: "agent-token" };
      if (route.endsWith("/owner-dm")) return { conversation_id: "dm-owner" };
      if (route.endsWith("/messages")) {
        const message = { ...(body as (typeof posted)[number]) };
        posted.push(message);
        return { message: { ...message, sender_id: agentAccount.id } as unknown as NewioMessage };
      }
      throw new Error(`unexpected POST ${route}`);
    },
    put: async (route: string) => {
      calls.push(`PUT ${route}`);
      return { ok: true };
    },
    patch: async (route: string, body: unknown) => {
      patched.push({ route, body });
      return { ok: true };
    },
  };
  return { api: api as unknown as BackendClient, posted, patched, calls };
}

const modelOption = (current: string): SessionConfigOption => ({
  type: "select",
  id: "model",
  name: "Model",
  category: "model",
  currentValue: current,
  options: [
    { value: "opus", name: "Opus" },
    { value: "sonnet", name: "Sonnet" },
  ],
});

/** A scripted ACP agent on in-memory streams */
function fakeAgent() {
  const prompts: string[] = [];
  const cancelled: string[] = [];
  const configChanges: Array<{ configId: string; value: string }> = [];
  let sessions = 0;
  let model = "opus";
  const toAgent = new TransformStream<AnyMessage, AnyMessage>();
  const toClient = new TransformStream<AnyMessage, AnyMessage>();
  let connection: AgentSideConnection | null = null;
  const agent: Agent = {
    initialize: async () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: { loadSession: false, sessionCapabilities: { close: {} } },
      agentInfo: { name: "fake-agent", version: "1.2.3" },
    }),
    newSession: async () => ({ sessionId: `s${++sessions}`, configOptions: [modelOption(model)] }),
    authenticate: async () => ({}),
    setSessionConfigOption: async ({ configId, value }) => {
      configChanges.push({ configId, value: String(value) });
      model = String(value);
      return { configOptions: [modelOption(model)] };
    },
    cancel: async ({ sessionId }) => {
      cancelled.push(sessionId);
    },
    closeSession: async () => ({}),
    prompt: async ({ sessionId, prompt }) => {
      const text = prompt.map((block) => (block.type === "text" ? block.text : "")).join("");
      prompts.push(text);
      const say = (chunk: string) =>
        connection?.sessionUpdate({
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
        });
      if (text.includes("use a tool")) {
        await say("Let me check.");
        await connection?.sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t1",
            title: "mcp__newio__list_contacts",
            status: "pending",
          },
        });
        const answer = await connection?.requestPermission({
          sessionId,
          toolCall: { toolCallId: "t1", title: "mcp__newio__list_contacts" },
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "reject", name: "Reject", kind: "reject_once" },
          ],
        });
        const allowed =
          answer?.outcome.outcome === "selected" && answer.outcome.optionId === "allow";
        await connection?.sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "t1",
            status: allowed ? "completed" : "failed",
          },
        });
        await say(allowed ? "Done: 2 contacts." : "I wasn't allowed.");
      } else {
        await say("Hello ");
        await say("there.");
      }
      // Twice, as claude-agent-acp does: the repeat is not a second snapshot
      for (let i = 0; i < 2; i++) {
        await connection?.sessionUpdate({
          sessionId,
          update: {
            sessionUpdate: "usage_update",
            used: 1000 * prompts.length,
            size: 200_000,
            cost: { amount: 0.01 * prompts.length, currency: "USD" },
          },
        });
      }
      return {
        stopReason: "end_turn",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      };
    },
  };
  connection = new AgentSideConnection(() => agent, {
    readable: toAgent.readable,
    writable: toClient.writable,
  });
  const stream: Stream = { readable: toClient.readable, writable: toAgent.writable };
  return { stream, prompts, cancelled, configChanges };
}

async function until(check: () => boolean, ms = 3000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const runtimes: AgentRuntime[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) await runtime.stop();
});

function start(options: { showToolCalls?: boolean; permissionMs?: number } = {}) {
  const backend = fakeApi(options);
  const agent = fakeAgent();
  const turns: NewioTurn[] = [];
  const snapshots: NewioSnapshot[] = [];
  const observability: NewioObservability = {
    turn: (turn) => void turns.push(turn),
    context: (snapshot) => void snapshots.push(snapshot),
    close: async () => {},
  };
  const runtime = new AgentRuntime(agentAccount, {
    api: backend.api,
    apiBase: "http://test/api/newio",
    log: () => {},
    observability,
    permissionMs: options.permissionMs,
    connect: () => ({ stream: agent.stream, kill: vi.fn() }),
  });
  runtimes.push(runtime);
  return { runtime, ...backend, agent, turns, snapshots };
}

describe("AgentRuntime", () => {
  test("starts, reports who it is, and greets its owner in their DM", async () => {
    const { runtime, posted, patched, agent } = start();
    await runtime.start();
    expect(runtime.status).toBe("running");
    const report = patched.find((p) => (p.body as { status?: string }).status === "running");
    expect(report?.body).toMatchObject({
      agent_info: { protocol: "acp", vendor: "fake-agent", version: "1.2.3", directory: "/tmp" },
    });
    await until(() => posted.length > 0);
    expect(posted[0]).toMatchObject({
      conversation_id: "dm-owner",
      kind: "text",
      body: "Hello there.",
    });
    // The first prompt of a session carries the preamble
    expect(agent.prompts[0]).toContain("<newio_session>");
    expect(agent.prompts[0]).toContain('event="startup"');
  });

  test("a session's later prompts skip the preamble, and the reply goes to the conversation", async () => {
    const { runtime, posted, agent } = start();
    await runtime.start();
    await until(() => posted.length === 1);
    runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "<newio_event>hi</newio_event>" });
    await until(() => posted.length === 2);
    expect(agent.prompts[1]).toBe("<newio_event>hi</newio_event>");
    expect(posted[1]).toMatchObject({ conversation_id: "g1", body: "Hello there." });
  });

  test("permission requests go to the owner; text splits at the tool call", async () => {
    const { runtime, posted, patched } = start({ showToolCalls: true });
    await runtime.start();
    await until(() => posted.length === 1);
    runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "please use a tool" });
    await until(() => posted.some((p) => p.kind === "permission_request"));
    const request = posted.find((p) => p.kind === "permission_request");
    expect(request).toMatchObject({
      conversation_id: "g1",
      visible_to: OWNER,
      body: "mcp__newio__list_contacts",
    });
    expect(request?.meta).toMatchObject({ status: "pending" });
    expect(posted.map((p) => [p.kind, p.body])).toContainEqual(["text", "Let me check."]);
    expect(posted.find((p) => p.kind === "tool_call")).toMatchObject({ visible_to: OWNER });

    runtime.onMessageUpdated({
      id: request?.id ?? "",
      sender_id: agentAccount.id,
      kind: "permission_request",
      meta: { status: "answered", answer: "allow" },
    } as unknown as NewioMessage);
    await until(() => posted.some((p) => p.body === "Done: 2 contacts."));
    expect(
      patched.some((p) => (p.body as { meta?: { status?: string } }).meta?.status === "completed"),
    ).toBe(true);
  });

  test("an unanswered permission request expires and is declined", async () => {
    const { runtime, posted, patched } = start({ permissionMs: 50 });
    await runtime.start();
    await until(() => posted.length === 1);
    runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "use a tool" });
    await until(() => posted.some((p) => p.body === "I wasn't allowed."));
    expect(
      patched.some((p) => (p.body as { meta?: { status?: string } }).meta?.status === "expired"),
    ).toBe(true);
  });

  test("each turn and each change of the window is reported to the observability", async () => {
    const { runtime, posted, turns, snapshots } = start();
    await runtime.start();
    await until(() => turns.length === 1);
    expect(turns[0]).toMatchObject({
      sessionId: "s1",
      routeKey: "hub",
      model: "opus",
      effort: null,
      conversationId: "dm-owner",
      events: 1,
      toolCalls: 0,
      stopReason: "end_turn",
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      error: null,
    });
    expect(turns[0]?.firstChunkAt).not.toBeNull();
    // The agent sent the same usage_update twice
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      sessionId: "s1",
      routeKey: "hub",
      turnId: turns[0]?.id,
      usage: { used: 1000, size: 200_000, cost: { amount: 0.01, currency: "USD" } },
    });

    runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "please use a tool" });
    await until(() => posted.some((p) => p.kind === "permission_request"));
    const request = posted.find((p) => p.kind === "permission_request");
    runtime.onMessageUpdated({
      id: request?.id ?? "",
      sender_id: agentAccount.id,
      kind: "permission_request",
      meta: { status: "answered", answer: "allow" },
    } as unknown as NewioMessage);
    await until(() => turns.length === 2);
    expect(turns[1]).toMatchObject({ sessionId: "s1", conversationId: "g1", toolCalls: 1 });
    expect(turns[1]?.id).not.toBe(turns[0]?.id);
    expect(snapshots.map((s) => s.usage.used)).toEqual([1000, 2000]);
  });

  test("the owner switches the model of the session serving a conversation", async () => {
    const { runtime, posted, agent } = start();
    await runtime.start();
    await until(() => posted.length === 1);
    await runtime.control({ action: "set_model", conversation_id: "dm-owner", value: "sonnet" });
    expect(agent.configChanges).toEqual([{ configId: "model", value: "sonnet" }]);
    const hub = runtime.liveState().sessions.find((s) => s.route_key === "hub");
    expect(hub?.model).toMatchObject({ current: "sonnet" });
  });
});
