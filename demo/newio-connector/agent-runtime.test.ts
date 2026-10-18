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
  NewioRuntime,
} from "../../backend/src/newio/contract.ts";
import { AgentRuntime, type RuntimeOptions } from "./agent-runtime.ts";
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
function fakeApi(
  options: {
    showToolCalls?: boolean;
    sessions?: Array<Record<string, unknown>>;
    groups?: Record<string, string | null>;
    workSessions?: Record<string, string | null>;
  } = {},
) {
  const posted: Array<{
    conversation_id: string;
    kind: string;
    body: string;
    visible_to: string | null;
    meta: Record<string, unknown>;
    id: string;
  }> = [];
  const patched: Array<{ route: string; body: unknown }> = [];
  const puts: Array<{ route: string; body: Record<string, unknown> }> = [];
  const calls: string[] = [];
  const api = {
    get: async (route: string) => {
      calls.push(`GET ${route}`);
      if (route.endsWith("/sessions")) return { sessions: options.sessions ?? [] };
      if (route.endsWith("/context")) return { owner: null, memory: null };
      const match = /\/conversations\/(.+)$/.exec(route);
      if (match?.[1]) {
        const id = match[1];
        const found = conversation(id, { show_tool_calls: !!options.showToolCalls });
        // Ids named in `groups` or `workSessions` are those, with the working directory given
        // (or none). Read at each call, so a test can move one to another folder
        if (options.groups && id in options.groups) {
          return { conversation: { ...found, kind: "group", working_dir: options.groups[id] } };
        }
        if (options.workSessions && id in options.workSessions) {
          return {
            conversation: {
              ...found,
              kind: "work_session",
              working_dir: options.workSessions[id],
            },
          };
        }
        return { conversation: found };
      }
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
    put: async (route: string, body: Record<string, unknown> = {}) => {
      calls.push(`PUT ${route}`);
      puts.push({ route, body });
      return { ok: true };
    },
    patch: async (route: string, body: unknown) => {
      patched.push({ route, body });
      return { ok: true };
    },
  };
  return { api: api as unknown as BackendClient, posted, patched, puts, calls };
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

/** The effort levels each model takes: as with Claude Code, they depend on the model */
const EFFORTS: Record<string, string[]> = { opus: ["low", "high"], sonnet: ["low"] };

const effortOption = (model: string, current: string): SessionConfigOption => ({
  type: "select",
  id: "effort",
  name: "Effort",
  category: "thought_level",
  currentValue: current,
  options: (EFFORTS[model] ?? []).map((level) => ({ value: level, name: level })),
});

const MODES = [
  { id: "default", name: "Manual" },
  { id: "plan", name: "Plan" },
  { id: "auto", name: "Auto" },
];

/** A scripted ACP agent on in-memory streams */
function fakeAgent(
  options: {
    effort?: boolean;
    load?: boolean;
    modes?: boolean;
    /** What the prompt response carries as its usage, to send something malformed */
    usage?: unknown;
  } = {},
) {
  const prompts: string[] = [];
  const cancelled: string[] = [];
  const closed: string[] = [];
  const loads: string[] = [];
  /** Every session opened or resumed, and the folder it was given */
  const opened: Array<{ sessionId: string; cwd: string; resumed: boolean }> = [];
  const configChanges: Array<{ configId: string; value: string }> = [];
  /** Every change with the session it was made in, and prompts in between, in order */
  const sets: Array<{ sessionId: string; configId: string; value: string }> = [];
  const events: string[] = [];
  const modeSets: Array<{ sessionId: string; modeId: string }> = [];
  const modesOf = () =>
    options.modes ? { modes: { currentModeId: "default", availableModes: MODES } } : {};
  /** The `_meta` each session was opened with */
  const metas: unknown[] = [];
  let sessions = 0;
  const state = new Map<string, { model: string; effort: string }>();
  const optionsOf = (sessionId: string): SessionConfigOption[] => {
    const { model, effort } = state.get(sessionId) ?? { model: "opus", effort: "low" };
    return [modelOption(model), ...(options.effort ? [effortOption(model, effort)] : [])];
  };
  const toAgent = new TransformStream<AnyMessage, AnyMessage>();
  const toClient = new TransformStream<AnyMessage, AnyMessage>();
  let connection: AgentSideConnection | null = null;
  const agent: Agent = {
    initialize: async () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: { loadSession: !!options.load, sessionCapabilities: { close: {} } },
      agentInfo: { name: "fake-agent", version: "1.2.3" },
    }),
    newSession: async ({ _meta, cwd }) => {
      metas.push(_meta);
      const sessionId = `s${++sessions}`;
      opened.push({ sessionId, cwd, resumed: false });
      state.set(sessionId, { model: "opus", effort: "low" });
      return { sessionId, configOptions: optionsOf(sessionId), ...modesOf() };
    },
    setSessionMode: async ({ sessionId, modeId }) => {
      modeSets.push({ sessionId, modeId });
      events.push(`mode=${modeId}`);
      return {};
    },
    // Like Claude Code, a loaded session comes back on the program's own model and effort
    loadSession: async ({ sessionId, _meta, cwd }) => {
      metas.push(_meta);
      loads.push(sessionId);
      opened.push({ sessionId, cwd, resumed: true });
      state.set(sessionId, { model: "opus", effort: "low" });
      return { configOptions: optionsOf(sessionId), ...modesOf() };
    },
    authenticate: async () => ({}),
    setSessionConfigOption: async ({ sessionId, configId, value }) => {
      configChanges.push({ configId, value: String(value) });
      sets.push({ sessionId, configId, value: String(value) });
      events.push(`${configId}=${value}`);
      const current = state.get(sessionId) ?? { model: "opus", effort: "low" };
      if (configId === "model") {
        const levels = EFFORTS[String(value)] ?? [];
        const effort = levels.includes(current.effort) ? current.effort : (levels[0] ?? "");
        state.set(sessionId, { model: String(value), effort });
      } else {
        state.set(sessionId, { ...current, effort: String(value) });
      }
      return { configOptions: optionsOf(sessionId) };
    },
    cancel: async ({ sessionId }) => {
      cancelled.push(sessionId);
    },
    closeSession: async ({ sessionId }) => {
      closed.push(sessionId);
      return {};
    },
    prompt: async ({ sessionId, prompt }) => {
      const text = prompt.map((block) => (block.type === "text" ? block.text : "")).join("");
      prompts.push(text);
      events.push("prompt");
      const say = (chunk: string) =>
        connection?.sessionUpdate({
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
        });
      if (text.includes("leave plan")) {
        // As Claude Code does when its plan is approved
        await connection?.sessionUpdate({
          sessionId,
          update: { sessionUpdate: "current_mode_update", currentModeId: "default" },
        });
      }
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
      if (text.includes("late usage")) {
        // An update the client only gets to after the prompt has returned
        setTimeout(() => {
          void connection?.sessionUpdate({
            sessionId,
            update: { sessionUpdate: "usage_update", used: 77_777, size: 200_000 },
          });
        }, 40);
      }
      return {
        stopReason: "end_turn",
        usage: (options.usage ?? {
          inputTokens: 10,
          outputTokens: 5,
          totalTokens: 15,
        }) as { inputTokens: number; outputTokens: number; totalTokens: number },
        ...(text.includes("with notes")
          ? { _meta: { quota: { model_usage: [{ model: "claude-opus-5-5" }] } } }
          : {}),
      };
    },
  };
  connection = new AgentSideConnection(() => agent, {
    readable: toAgent.readable,
    writable: toClient.writable,
  });
  const stream: Stream = { readable: toClient.readable, writable: toAgent.writable };
  return {
    stream,
    prompts,
    cancelled,
    closed,
    loads,
    opened,
    configChanges,
    sets,
    events,
    metas,
    modeSets,
  };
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

/** The test agent with some of its runtime changed, as the owner saving the Runtime tab does */
const withRuntime = (patch: Partial<NewioRuntime>): NewioAgent => ({
  ...agentAccount,
  runtime: { ...(agentAccount.runtime as NewioRuntime), ...patch },
});

function start(
  options: {
    showToolCalls?: boolean;
    permissionMs?: number;
    idleMs?: number;
    /** What the owner set in the Runtime tab */
    runtime?: Partial<NewioRuntime>;
    /** The session rows the backend has for the agent */
    sessions?: Array<Record<string, unknown>>;
    /** Conversation ids that are groups, with their working directory (or null for none) */
    groups?: Record<string, string | null>;
    /** The same for Work Sessions */
    workSessions?: Record<string, string | null>;
    effort?: boolean;
    load?: boolean;
    modes?: boolean;
    usage?: unknown;
    /** Stands in for reading the agent's own record of a turn */
    engineUsage?: RuntimeOptions["engineUsage"];
  } = {},
) {
  const backend = fakeApi(options);
  const agent = fakeAgent(options);
  const logs: string[] = [];
  const turns: NewioTurn[] = [];
  const snapshots: NewioSnapshot[] = [];
  const observability: NewioObservability = {
    turn: (turn) => void turns.push(turn),
    context: (snapshot) => void snapshots.push(snapshot),
    close: async () => {},
  };
  const runtime = new AgentRuntime(withRuntime(options.runtime ?? {}), {
    api: backend.api,
    apiBase: "http://test/api/newio",
    log: (line) => void logs.push(line),
    observability,
    permissionMs: options.permissionMs,
    idleMs: options.idleMs,
    engineUsage: options.engineUsage,
    connect: () => ({ stream: agent.stream, kill: vi.fn() }),
  });
  runtimes.push(runtime);
  return { runtime, ...backend, agent, turns, snapshots, logs };
}

/** A session row as the backend stores it */
const stored = (row: Record<string, unknown>) => ({
  route_key: "hub",
  acp_session_id: "old",
  model: null,
  mode: null,
  handoff_note: null,
  pick_model: null,
  pick_mode: null,
  status: "open",
  ...row,
});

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

  test("a control for a group with a working directory reaches the group's own session", async () => {
    const { runtime, posted } = start({ groups: { g1: null, g2: "/srv/app" } });
    await runtime.start();
    await until(() => posted.length === 1);
    await runtime.control({ action: "set_model", conversation_id: "g2", value: "sonnet" });
    await runtime.control({ action: "set_mode", conversation_id: "g1", value: "auto" });
    const keys = runtime.liveState().sessions.map((s) => s.route_key);
    // The group with a folder has its spoke; the one without is the hub's, as before
    expect(keys).toContain("grp:g2");
    expect(keys).not.toContain("grp:g1");
    const spoke = runtime.liveState().sessions.find((s) => s.route_key === "grp:g2");
    expect(spoke).toMatchObject({ kind: "spoke", model: { current: "sonnet" } });
  });

  describe("a conversation's working directory", () => {
    test("a group or Work Session with its own folder opens there; every other session stays in the agent's own", async () => {
      const { runtime, posted, agent, puts } = start({
        groups: { g1: null, g2: "/srv/app" },
        workSessions: { w1: "/srv/site" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "grp:g2", replyTo: "g2", text: "in the app" });
      runtime.deliver({ routeKey: "ws:w1", replyTo: "w1", text: "in the site" });
      runtime.deliver({ routeKey: "cron:c1", replyTo: null, text: "a cron job" });
      await until(() => agent.opened.length === 4);

      // Where each session opened, as saved with it
      const folders: Record<string, unknown> = {};
      for (const put of puts) {
        const key = /\/sessions\/(.+)$/.exec(put.route)?.[1];
        if (key) folders[decodeURIComponent(key)] = put.body.cwd;
      }
      expect(folders).toEqual({
        hub: "/tmp",
        "grp:g2": "/srv/app",
        "ws:w1": "/srv/site",
        "cron:c1": "/tmp",
      });
      // The group without a folder is the hub's, and it opened nothing new
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "in the hub" });
      // The greeting, the group, the Work Session and this (a cron turn posts nothing)
      await until(() => posted.length === 4);
      expect(agent.opened).toHaveLength(4);
      // Only the sessions in a conversation's own folder are told so
      const told = agent.prompts.filter((prompt) => prompt.includes("You work in"));
      expect(told).toHaveLength(2);
      expect(told[0]).toContain("You work in `/srv/app`, this conversation's working directory");
      expect(agent.prompts[0]).not.toContain("You work in");
    });

    test("an isolated agent's group session opens in its folder, its DM in the agent's own", async () => {
      const { runtime, posted, agent } = start({
        runtime: { session_mode: "isolated" },
        groups: { g2: "/srv/app" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "conv:g2", replyTo: "g2", text: "in the app" });
      await until(() => agent.opened.length === 2);
      expect(agent.opened.map((o) => o.cwd)).toEqual(["/tmp", "/srv/app"]);
    });

    test("when its folder changes, the next turn moves to a fresh session there", async () => {
      const groups: Record<string, string | null> = { g2: "/srv/a" };
      const { runtime, posted, agent, puts } = start({ groups });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "grp:g2", replyTo: "g2", text: "first" });
      await until(() => posted.length === 2);
      const first = agent.opened.at(-1);
      expect(first?.cwd).toBe("/srv/a");

      groups.g2 = "/srv/b";
      runtime.deliver({ routeKey: "grp:g2", replyTo: "g2", text: "second" });
      await until(() => posted.length === 3);
      expect(agent.closed).toContain(first?.sessionId);
      expect(agent.opened.at(-1)).toMatchObject({ cwd: "/srv/b", resumed: false });
      // A fresh session gets the preamble again, and the folder is saved with it
      expect(agent.prompts.at(-1)).toContain("You work in `/srv/b`");
      const saved = puts.filter((p) => p.route.endsWith("/sessions/grp%3Ag2")).at(-1);
      expect(saved?.body).toMatchObject({ status: "open", cwd: "/srv/b" });
      // The hub never moved
      expect(agent.opened[0]?.cwd).toBe("/tmp");
      expect(agent.closed).not.toContain(agent.opened[0]?.sessionId);
    });

    test("a stored session is resumed only in the folder it was opened in", async () => {
      const resume = async (storedCwd: string | null) => {
        const { runtime, posted, agent } = start({
          load: true,
          groups: { g2: "/srv/b" },
          sessions: [stored({ route_key: "grp:g2", acp_session_id: "old", cwd: storedCwd })],
        });
        await runtime.start();
        await until(() => posted.length === 1);
        runtime.deliver({ routeKey: "grp:g2", replyTo: "g2", text: "hi" });
        await until(() => posted.length === 2);
        const opened = agent.opened.find((o) => o.cwd === "/srv/b");
        await runtime.stop();
        return opened;
      };
      expect(await resume("/srv/a")).toMatchObject({ resumed: false });
      expect(await resume("/srv/b")).toMatchObject({ sessionId: "old", resumed: true });
      // A row saved before sessions recorded their folder resumes as it always did
      expect(await resume(null)).toMatchObject({ sessionId: "old", resumed: true });
    });
  });

  describe("the agent's model and effort", () => {
    const optionReports = (patched: Array<{ body: unknown }>) =>
      patched
        .map((p) => (p.body as { config_options?: unknown }).config_options)
        .filter((options) => options !== undefined);

    test("an agent with neither set is left alone, and what its program offers is reported once", async () => {
      const { runtime, posted, patched, agent } = start({ effort: true });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.sets).toEqual([]);
      expect(optionReports(patched)).toEqual([
        {
          models: [
            { value: "opus", name: "Opus" },
            { value: "sonnet", name: "Sonnet" },
          ],
          efforts: {
            opus: [
              { value: "low", name: "low" },
              { value: "high", name: "high" },
            ],
          },
        },
      ]);
    });

    test("a fresh session is put on them before its first prompt: the model, then the effort", async () => {
      const { runtime, posted, agent, turns } = start({
        effort: true,
        runtime: { model: "opus", effort: "high" },
      });
      await runtime.start();
      await until(() => turns.length === 1);
      // Already on opus: only the effort had to change
      expect(agent.events).toEqual(["effort=high", "prompt"]);
      expect(turns[0]).toMatchObject({ model: "opus", effort: "high" });

      runtime.agent = withRuntime({ model: "sonnet", effort: "low" });
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.events).toEqual(["effort=high", "prompt", "model=sonnet", "prompt"]);
      expect(turns[1]).toMatchObject({ model: "sonnet", effort: "low" });
      const hub = runtime.liveState().sessions.find((s) => s.route_key === "hub");
      expect(hub).toMatchObject({
        model: { current: "sonnet" },
        effort: { current: "low", options: [{ value: "low", name: "low" }] },
        pick: null,
      });
    });

    test("the levels of each model seen are reported, and nothing again until they change", async () => {
      const { runtime, posted, patched } = start({ effort: true, runtime: { model: "sonnet" } });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      const reports = optionReports(patched);
      expect(reports).toHaveLength(2);
      expect(reports[1]).toMatchObject({
        efforts: {
          opus: [
            { value: "low", name: "low" },
            { value: "high", name: "high" },
          ],
          sonnet: [{ value: "low", name: "low" }],
        },
      });
    });

    test("an effort the model doesn't take is skipped, and said once", async () => {
      const { runtime, posted, agent, logs } = start({
        effort: true,
        runtime: { model: "sonnet", effort: "high" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.sets).toEqual([{ sessionId: "s1", configId: "model", value: "sonnet" }]);
      expect(logs.filter((line) => line.includes('no effort like "high"'))).toHaveLength(1);
    });

    test("every session of the agent gets them, each in its own ACP session", async () => {
      const { runtime, posted, agent } = start({
        runtime: { session_mode: "isolated", model: "sonnet" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "conv:a", replyTo: "a", text: "hi" });
      runtime.deliver({ routeKey: "conv:b", replyTo: "b", text: "hi" });
      await until(() => posted.length === 3);
      expect(agent.sets.map((set) => `${set.sessionId} ${set.configId}=${set.value}`)).toEqual(
        expect.arrayContaining(["s1 model=sonnet", "s2 model=sonnet", "s3 model=sonnet"]),
      );
      expect(agent.sets).toHaveLength(3);
    });

    test("two agents in one conversation keep their own session and model", async () => {
      const first = start({ runtime: { model: "sonnet" } });
      const second = start({ runtime: { model: "opus" } });
      await first.runtime.start();
      await second.runtime.start();
      first.runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      second.runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => first.posted.length === 2 && second.posted.length === 2);
      expect(first.agent.sets).toEqual([{ sessionId: "s1", configId: "model", value: "sonnet" }]);
      expect(second.agent.sets).toEqual([]);
      expect(first.turns.map((turn) => turn.model)).toEqual(["sonnet", "sonnet"]);
      expect(second.turns.map((turn) => turn.model)).toEqual(["opus", "opus"]);
    });

    test("a resumed session is put back on them", async () => {
      const { runtime, posted, agent } = start({
        effort: true,
        load: true,
        sessions: [stored({ model: "opus" })],
        runtime: { model: "sonnet", effort: "low" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.loads).toEqual(["old"]);
      expect(agent.sets).toEqual([{ sessionId: "old", configId: "model", value: "sonnet" }]);
    });

    test("without them, a resumed session returns to the model it last ran on, as before", async () => {
      const { runtime, posted, agent } = start({
        load: true,
        sessions: [stored({ model: "sonnet" })],
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.sets).toEqual([{ sessionId: "old", configId: "model", value: "sonnet" }]);
    });

    test("with a model set, the one a session last ran on is not put back", async () => {
      const { runtime, posted, agent } = start({
        load: true,
        sessions: [stored({ model: "sonnet" })],
        runtime: { model: "opus" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.sets).toEqual([]);
    });

    test("a session opened after a rotation or an idle close gets them again", async () => {
      const { runtime, posted, agent } = start({ runtime: { model: "sonnet" }, idleMs: 300 });
      await runtime.start();
      await until(() => posted.length === 1);
      await runtime.control({ action: "new_session", conversation_id: "dm-owner" });
      await until(() => agent.closed.includes("s1"));
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      await until(() => agent.closed.includes("s2"));
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi again" });
      await until(() => posted.length === 3);
      expect(agent.sets.map((set) => `${set.sessionId} ${set.configId}=${set.value}`)).toEqual([
        "s1 model=sonnet",
        "s2 model=sonnet",
        "s3 model=sonnet",
      ]);
    });

    test("the model picked for a conversation outranks the agent's, and is saved as a pick", async () => {
      const { runtime, posted, puts, agent } = start({ runtime: { model: "opus" } });
      await runtime.start();
      await until(() => posted.length === 1);
      await runtime.control({ action: "set_model", conversation_id: "dm-owner", value: "sonnet" });
      expect(puts.at(-1)?.body).toMatchObject({ pick_model: "sonnet", acp_session_id: "s1" });
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      // The next turn doesn't put the agent's model back, nor does its save touch the pick
      expect(agent.sets).toEqual([{ sessionId: "s1", configId: "model", value: "sonnet" }]);
      expect(puts.at(-1)?.body).not.toHaveProperty("pick_model");
      expect(runtime.liveState().sessions[0]).toMatchObject({ pick: "sonnet" });
    });

    test("a pick the backend stored is applied when its session opens", async () => {
      const { runtime, posted, agent } = start({
        load: true,
        sessions: [stored({ pick_model: "sonnet" })],
        runtime: { model: "opus" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.sets).toEqual([{ sessionId: "old", configId: "model", value: "sonnet" }]);
    });

    test("changing the agent's model drops the picks and reaches idle sessions at once", async () => {
      const { runtime, posted, agent } = start({ runtime: { effort: null } });
      await runtime.start();
      await until(() => posted.length === 1);
      await runtime.control({ action: "set_model", conversation_id: "dm-owner", value: "sonnet" });
      // Effort alone leaves the pick
      runtime.agent = withRuntime({ effort: "low" });
      expect(runtime.liveState().sessions[0]).toMatchObject({ pick: "sonnet" });
      runtime.agent = withRuntime({ effort: "low", model: "opus" });
      await until(() => agent.sets.length === 2);
      expect(agent.sets[1]).toEqual({ sessionId: "s1", configId: "model", value: "opus" });
      expect(runtime.liveState().sessions[0]).toMatchObject({ pick: null });
    });

    test("a session in a turn keeps its model until the next turn starts", async () => {
      const { runtime, posted, agent } = start();
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "please use a tool" });
      await until(() => posted.some((p) => p.kind === "permission_request"));
      runtime.agent = withRuntime({ model: "sonnet" });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(agent.sets).toEqual([]);
      const request = posted.find((p) => p.kind === "permission_request");
      runtime.onMessageUpdated({
        id: request?.id ?? "",
        sender_id: agentAccount.id,
        kind: "permission_request",
        meta: { status: "answered", answer: "allow" },
      } as unknown as NewioMessage);
      await until(() => posted.some((p) => p.body === "Done: 2 contacts."));
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => agent.prompts.length === 3);
      expect(agent.events.slice(-2)).toEqual(["model=sonnet", "prompt"]);
    });
  });

  describe("the agent's sub-agent policy", () => {
    const off = { claudeCode: { options: { disallowedTools: ["Agent"] } } };

    test("an agent that decides by itself opens its sessions with nothing added", async () => {
      const { runtime, posted, agent } = start();
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.metas).toEqual([undefined]);
    });

    test("a new session is opened with it, and so is each one after", async () => {
      const { runtime, posted, agent } = start({
        runtime: { session_mode: "isolated", subagents: "off" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "conv:a", replyTo: "a", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.metas).toEqual([off, off]);
    });

    test("a resumed session is loaded with it too", async () => {
      const { runtime, posted, agent } = start({
        load: true,
        sessions: [stored({})],
        runtime: { subagents: "off" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.loads).toEqual(["old"]);
      expect(agent.metas).toEqual([off]);
    });

    test("a change reaches the sessions opened after it", async () => {
      const { runtime, posted, agent } = start({ runtime: { session_mode: "isolated" } });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.agent = withRuntime({ session_mode: "isolated", subagents: "off" });
      runtime.deliver({ routeKey: "conv:a", replyTo: "a", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.metas).toEqual([undefined, off]);
    });
  });

  describe("the agent's permission mode", () => {
    const modeOf = (runtime: AgentRuntime) => runtime.liveState().sessions[0]?.mode?.current;

    test("an agent without one is left in its program's own mode, and its modes are reported", async () => {
      const { runtime, posted, patched, agent } = start({ modes: true });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.modeSets).toEqual([]);
      const reports = patched
        .map((p) => (p.body as { config_options?: { modes?: unknown } }).config_options)
        .filter((options) => options !== undefined);
      expect(reports).toHaveLength(1);
      expect(reports[0]?.modes).toEqual([
        { value: "default", name: "Manual" },
        { value: "plan", name: "Plan" },
        { value: "auto", name: "Auto" },
      ]);
    });

    test("a session opens in it, before its first prompt", async () => {
      const { runtime, posted, agent } = start({
        modes: true,
        runtime: { permission_mode: "plan" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.events).toEqual(["mode=plan", "prompt"]);
      expect(modeOf(runtime)).toBe("plan");
    });

    test("a mode the agent moves to by itself is left alone", async () => {
      const { runtime, posted, agent } = start({
        modes: true,
        runtime: { permission_mode: "plan" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "leave plan" });
      await until(() => posted.length === 2);
      expect(modeOf(runtime)).toBe("default");
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 3);
      expect(agent.modeSets).toEqual([{ sessionId: "s1", modeId: "plan" }]);
    });

    test("a resumed session, and one opened after a rotation, open in it again", async () => {
      const { runtime, posted, agent } = start({
        modes: true,
        load: true,
        sessions: [stored({ mode: "auto" })],
        runtime: { permission_mode: "plan" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      // The mode it was last in is not put back when the agent has one
      expect(agent.modeSets).toEqual([{ sessionId: "old", modeId: "plan" }]);
      await runtime.control({ action: "new_session", conversation_id: "dm-owner" });
      await until(() => agent.closed.includes("old"));
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.modeSets.at(-1)).toEqual({ sessionId: "s1", modeId: "plan" });
    });

    test("without one, a resumed session returns to the mode it was last in, as before", async () => {
      const { runtime, posted, agent } = start({
        modes: true,
        load: true,
        sessions: [stored({ mode: "auto" })],
      });
      await runtime.start();
      await until(() => posted.length === 1);
      expect(agent.modeSets).toEqual([{ sessionId: "old", modeId: "auto" }]);
    });

    test("the mode picked for a conversation outranks the agent's, and is saved as a pick", async () => {
      const { runtime, posted, puts, agent } = start({
        modes: true,
        runtime: { permission_mode: "plan" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      await runtime.control({ action: "set_mode", conversation_id: "dm-owner", value: "auto" });
      expect(puts.at(-1)?.body).toMatchObject({ pick_mode: "auto", pick_model: null });
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.modeSets.map((set) => set.modeId)).toEqual(["plan", "auto"]);
      expect(runtime.liveState().sessions[0]).toMatchObject({ pick_mode: "auto" });
    });

    test("changing the agent's mode drops the picks and reaches idle sessions at once", async () => {
      const { runtime, posted, agent } = start({ modes: true });
      await runtime.start();
      await until(() => posted.length === 1);
      await runtime.control({ action: "set_mode", conversation_id: "dm-owner", value: "auto" });
      // The model alone leaves the picked mode
      runtime.agent = withRuntime({ model: "opus" });
      expect(runtime.liveState().sessions[0]).toMatchObject({ pick_mode: "auto" });
      runtime.agent = withRuntime({ model: "opus", permission_mode: "plan" });
      await until(() => agent.modeSets.length === 2);
      expect(agent.modeSets[1]).toEqual({ sessionId: "s1", modeId: "plan" });
      expect(runtime.liveState().sessions[0]).toMatchObject({ pick_mode: null });
    });

    test("a mode the program doesn't offer is skipped, and said once", async () => {
      const { runtime, posted, agent, logs } = start({
        modes: true,
        runtime: { permission_mode: "yolo" },
      });
      await runtime.start();
      await until(() => posted.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "hi" });
      await until(() => posted.length === 2);
      expect(agent.modeSets).toEqual([]);
      expect(logs.filter((line) => line.includes('no permission mode like "yolo"'))).toHaveLength(
        1,
      );
    });
  });

  describe("what a turn records", () => {
    const answer = (runtime: AgentRuntime, posted: Array<{ kind: string; id: string }>) => {
      const request = posted.find((p) => p.kind === "permission_request");
      runtime.onMessageUpdated({
        id: request?.id ?? "",
        sender_id: agentAccount.id,
        kind: "permission_request",
        meta: { status: "answered", answer: "allow" },
      } as unknown as NewioMessage);
    };

    test("the time it waited on its owner, apart from how long it took", async () => {
      const { runtime, posted, turns } = start();
      await runtime.start();
      await until(() => turns.length === 1);
      expect(turns[0]).toMatchObject({ permissionWaitMs: 0, permissionRequests: 0 });

      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "please use a tool" });
      await until(() => posted.some((p) => p.kind === "permission_request"));
      await new Promise((resolve) => setTimeout(resolve, 80));
      answer(runtime, posted);
      await until(() => turns.length === 2);
      const turn = turns[1] as NewioTurn;
      expect(turn.permissionRequests).toBe(1);
      expect(turn.permissionWaitMs).toBeGreaterThanOrEqual(80);
      expect(turn.permissionWaitMs).toBeLessThanOrEqual(turn.endedAt - turn.startedAt);
    });

    test("its first output and the first chunk of its answer", async () => {
      const { runtime, turns } = start();
      await runtime.start();
      await until(() => turns.length === 1);
      const turn = turns[0] as NewioTurn;
      expect(turn.firstOutputAt).not.toBeNull();
      expect(turn.firstChunkAt).toBe(turn.firstOutputAt);
    });

    test("the model it started on, even when the owner switches during it", async () => {
      const { runtime, posted, turns } = start();
      await runtime.start();
      await until(() => turns.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "dm-owner", text: "please use a tool" });
      await until(() => posted.some((p) => p.kind === "permission_request"));
      await runtime.control({ action: "set_model", conversation_id: "dm-owner", value: "sonnet" });
      answer(runtime, posted);
      await until(() => turns.length === 2);
      expect(turns[1]).toMatchObject({ model: "opus" });
      expect(runtime.liveState().sessions[0]?.model).toMatchObject({ current: "sonnet" });
    });

    test("who the agent said it was, and the notes on its response", async () => {
      const { runtime, posted, turns, snapshots } = start();
      await runtime.start();
      await until(() => turns.length === 1);
      expect(turns[0]?.agentInfo).toMatchObject({ name: "fake-agent", version: "1.2.3" });
      expect(turns[0]?.meta).toBeNull();
      expect(snapshots[0]?.agentInfo).toMatchObject({ name: "fake-agent" });
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "with notes" });
      await until(() => posted.length === 2);
      await until(() => turns.length === 2);
      expect(turns[1]?.meta).toEqual({ quota: { model_usage: [{ model: "claude-opus-5-5" }] } });
    });

    test("no usage at all when the agent's is malformed, instead of a row the backend refuses", async () => {
      const { runtime, turns } = start({
        usage: { inputTokens: 10, outputTokens: -5, totalTokens: Number.NaN },
      });
      await runtime.start();
      await until(() => turns.length === 1);
      expect(turns[0]?.usage).toBeNull();
    });

    test("a window update handled after its turn returned still belongs to that turn", async () => {
      const { runtime, posted, turns, snapshots } = start();
      await runtime.start();
      await until(() => turns.length === 1);
      runtime.deliver({ routeKey: "hub", replyTo: "g1", text: "late usage" });
      await until(() => posted.length === 2);
      await until(() => snapshots.some((s) => s.usage.used === 77_777));
      const late = snapshots.find((s) => s.usage.used === 77_777);
      expect(turns).toHaveLength(2);
      expect(late?.turnId).toBe(turns[1]?.id);
    });
  });

  describe("an agent that reports only its last model call", () => {
    const whole = {
      usage: {
        inputTokens: 126_463,
        outputTokens: 1646,
        cachedReadTokens: 24_570,
        totalTokens: 152_679,
      },
      modelCalls: 5,
      modelExact: "omniroute/omini-unlimited",
    };

    test("is counted for the whole turn, from its own record, with what it reported kept", async () => {
      const windows: Array<{ type: unknown; reported: unknown; env: unknown }> = [];
      const { runtime, turns } = start({
        runtime: { type: "opencode", env: { HOME: "/home/agent" } },
        engineUsage: async (type, window) => {
          windows.push({ type, reported: window.reported, env: window.env });
          return whole;
        },
      });
      await runtime.start();
      await until(() => turns.length === 1);
      const turn = turns[0] as NewioTurn;
      expect(turn).toMatchObject({
        usage: whole.usage,
        usageScope: "turn",
        usageSource: "engine_log",
        modelCalls: 5,
        modelExact: "omniroute/omini-unlimited",
        reportedUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      });
      // Asked for its type, with what it reported and the environment it runs in
      expect(windows).toEqual([
        {
          type: "opencode",
          reported: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          env: { HOME: "/home/agent" },
        },
      ]);
    });

    test("keeps what it reported, unmarked, when its record cannot be read", async () => {
      const { runtime, turns } = start({
        runtime: { type: "codex" },
        engineUsage: async () => null,
      });
      await runtime.start();
      await until(() => turns.length === 1);
      const turn = turns[0] as NewioTurn;
      expect(turn.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
      expect(turn).not.toHaveProperty("usageScope");
      expect(turn).not.toHaveProperty("usageSource");
    });

    test("a reader that throws costs the turn nothing but the correction", async () => {
      const { runtime, turns } = start({
        runtime: { type: "codex" },
        engineUsage: async () => {
          throw new Error("the rollout file changed shape");
        },
      });
      await runtime.start();
      await until(() => turns.length === 1);
      expect(turns[0]?.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    });
  });
});
