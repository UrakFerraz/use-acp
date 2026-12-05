import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  AcpHub,
  AWAIT_TURN_METHOD,
  type ChildHandlers,
  type ChildLink,
  HUB_META_KEY,
  type HubOptions,
  type HubSocket,
} from "./hub-core.ts";

// biome-ignore lint/suspicious/noExplicitAny: test messages are free-form JSON
type Msg = any;

class FakeSocket implements HubSocket {
  sent: Msg[] = [];
  closed: { code?: number; reason?: string } | null = null;
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  /** Messages with this method, or the response to this id */
  byMethod(method: string) {
    return this.sent.filter((m) => m.method === method);
  }
  response(id: number | string) {
    return this.sent.find((m) => m.id === id && m.method === undefined);
  }
}

class FakeChild implements ChildLink {
  pid = 1000;
  received: Msg[] = [];
  killed = false;
  constructor(
    readonly handlers: ChildHandlers,
    pid: number,
  ) {
    this.pid = pid;
  }
  send(text: string) {
    this.received.push(JSON.parse(text));
  }
  kill() {
    this.killed = true;
  }
  /** The agent says something */
  say(message: Msg) {
    this.handlers.onMessage(JSON.stringify({ jsonrpc: "2.0", ...message }));
  }
  exit() {
    this.handlers.onExit();
  }
  /** The request the hub forwarded for this method, to answer by id */
  request(method: string) {
    return this.received.filter((m) => m.method === method).at(-1);
  }
}

function setup(options: Partial<HubOptions> = {}) {
  const children: FakeChild[] = [];
  const hub = new AcpHub({
    spawn: (handlers) => {
      const child = new FakeChild(handlers, 100 + children.length);
      children.push(child);
      return child;
    },
    ...options,
  });
  return { hub, children };
}

const send = (conn: { message(text: string): void }, message: Msg) =>
  conn.message(JSON.stringify({ jsonrpc: "2.0", ...message }));

/** Connects a persistent page and gets the agent initialized and a session created on it. */
function session(hub: AcpHub, children: FakeChild[], clientId = "tab-1", sessionId = "s1") {
  const socket = new FakeSocket();
  const conn = hub.connect(socket, clientId);
  const child = children.at(-1) as FakeChild;
  send(conn, { id: 0, method: "initialize", params: { protocolVersion: 1 } });
  child.say({
    id: child.request("initialize")?.id,
    result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
  });
  send(conn, { id: 1, method: "session/new", params: { cwd: "/w" } });
  child.say({
    id: child.request("session/new")?.id,
    result: {
      sessionId,
      modes: { currentModeId: "ask" },
      configOptions: [{ id: "model", currentValue: "a" }],
    },
  });
  return { socket, conn, child };
}

const update = (sessionId: string, text: string, kind = "agent_message_chunk") => ({
  method: "session/update",
  params: { sessionId, update: { sessionUpdate: kind, content: { type: "text", text } } },
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ephemeral connections (no client id)", () => {
  test("a child per socket, messages passed through untouched, killed on close", () => {
    const { hub, children } = setup();
    const a = new FakeSocket();
    const b = new FakeSocket();
    const connA = hub.connect(a, null);
    hub.connect(b, null);
    expect(children).toHaveLength(2);

    connA.message('{"jsonrpc":"2.0","id":7,"method":"initialize"}');
    expect(children[0]?.received).toEqual([{ jsonrpc: "2.0", id: 7, method: "initialize" }]);
    children[0]?.say({ id: 7, result: { ok: true } });
    expect(a.sent).toEqual([{ jsonrpc: "2.0", id: 7, result: { ok: true } }]);
    expect(b.sent).toEqual([]);

    connA.close();
    expect(children[0]?.killed).toBe(true);
    expect(children[1]?.killed).toBe(false);
    expect(hub.status().ephemeralConnections).toBe(1);
  });

  test("the socket is closed when its agent exits", () => {
    const { hub, children } = setup();
    const socket = new FakeSocket();
    hub.connect(socket, null);
    children[0]?.exit();
    expect(socket.closed?.code).toBe(1011);
    expect(hub.status().ephemeralConnections).toBe(0);
  });
});

describe("persistent clients", () => {
  test("the agent outlives its socket, and the same client id re-attaches to it", () => {
    const { hub, children } = setup();
    const first = session(hub, children);
    first.conn.close();
    expect(first.child.killed).toBe(false);
    expect(hub.status().clients).toMatchObject([{ clientId: "tab-1", attached: false }]);

    const second = new FakeSocket();
    hub.connect(second, "tab-1");
    expect(children).toHaveLength(1);
    expect(hub.status().clients).toMatchObject([{ attached: true }]);
  });

  test("different client ids get different agents", () => {
    const { hub, children } = setup();
    hub.connect(new FakeSocket(), "tab-1");
    hub.connect(new FakeSocket(), "tab-2");
    expect(children).toHaveLength(2);
  });

  test("a newer socket replaces the older one of the same client", () => {
    const { hub, children } = setup();
    const { socket: oldSocket, conn: oldConn, child } = session(hub, children);
    const next = new FakeSocket();
    hub.connect(next, "tab-1");
    expect(oldSocket.closed?.code).toBe(4001);

    // Anything the old socket says now is ignored, and its late close does not detach the new one
    send(oldConn, { id: 5, method: "session/list", params: {} });
    expect(child.request("session/list")).toBeUndefined();
    oldConn.close();
    expect(hub.status().clients).toMatchObject([{ attached: true }]);
  });

  test("initialize reaches the agent once; later ones are answered from the first answer", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    conn.close();

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 0, method: "initialize", params: { protocolVersion: 1 } });
    expect(child.received.filter((m) => m.method === "initialize")).toHaveLength(1);
    expect(next.response(0)).toMatchObject({
      result: { agentCapabilities: { loadSession: true } },
    });
  });

  test("request ids are rewritten, so a reloaded page's ids cannot collide with orphaned ones", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    send(conn, { id: 9, method: "session/prompt", params: { sessionId: "s1", prompt: [] } });
    conn.close();

    // The new page also starts at id 9
    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 9, method: "session/list", params: {} });
    const [prompt, list] = [child.request("session/prompt"), child.request("session/list")];
    expect(prompt?.id).not.toBe(list?.id);

    child.say({ id: list?.id, result: { sessions: [] } });
    expect(next.response(9)).toMatchObject({ result: { sessions: [] } });
    // The orphaned prompt's answer does not leak to the page that never asked
    child.say({ id: prompt?.id, result: { stopReason: "end_turn" } });
    expect(next.sent.filter((m) => m.result?.stopReason)).toEqual([]);
  });

  test("a response goes back with the id the page used", () => {
    const { hub, children } = setup();
    const { socket, conn, child } = session(hub, children);
    send(conn, { id: "abc", method: "session/list", params: {} });
    child.say({ id: child.request("session/list")?.id, result: { sessions: [1] } });
    expect(socket.response("abc")).toMatchObject({ result: { sessions: [1] } });
  });

  test("an agent that exits closes the socket and is forgotten", () => {
    const { hub, children } = setup();
    const { socket, child } = session(hub, children);
    child.exit();
    expect(socket.closed?.code).toBe(1011);
    expect(hub.status().clients).toEqual([]);

    // The next page gets a fresh agent
    hub.connect(new FakeSocket(), "tab-1");
    expect(children).toHaveLength(2);
  });

  test("an idle agent is stopped after the ttl, but not while a turn is running", () => {
    const { hub, children } = setup({ idleTtlMs: 1000 });
    const { conn, child } = session(hub, children);
    send(conn, { id: 2, method: "session/prompt", params: { sessionId: "s1", prompt: [] } });
    conn.close();

    vi.advanceTimersByTime(5000);
    expect(child.killed).toBe(false);

    child.say({ id: child.request("session/prompt")?.id, result: { stopReason: "end_turn" } });
    vi.advanceTimersByTime(1000);
    // The turn ended while no page was attached; the agent is idle from the next ttl on
    vi.advanceTimersByTime(1000);
    expect(child.killed).toBe(true);
    expect(hub.status().clients).toEqual([]);
  });

  test("a page that comes back in time keeps the agent", () => {
    const { hub, children } = setup({ idleTtlMs: 1000 });
    const { conn, child } = session(hub, children);
    conn.close();
    vi.advanceTimersByTime(900);
    hub.connect(new FakeSocket(), "tab-1");
    vi.advanceTimersByTime(5000);
    expect(child.killed).toBe(false);
  });

  test("shutdown stops every agent and closes every socket", () => {
    const { hub, children } = setup();
    const { socket } = session(hub, children);
    const ephemeral = new FakeSocket();
    hub.connect(ephemeral, null);
    hub.shutdown();
    expect(children.every((c) => c.killed)).toBe(true);
    expect(socket.closed?.code).toBe(1001);
    const late = new FakeSocket();
    hub.connect(late, "x");
    expect(late.closed?.code).toBe(1013);
  });
});

describe("sessions that outlive the page", () => {
  test("a load of a live session is answered from the hub: the replay, then the response", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    send(conn, {
      id: 2,
      method: "session/prompt",
      params: { sessionId: "s1", prompt: [{ type: "text", text: "hello" }] },
    });
    child.say(update("s1", "Hi "));
    child.say(update("s1", "there"));
    child.say({
      method: "session/update",
      params: {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read" },
      },
    });
    conn.close();

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 0, method: "session/load", params: { sessionId: "s1", cwd: "/w" } });

    // Nothing was sent to the agent: it is mid-turn, and a load could disturb it
    expect(child.received.filter((m) => m.method === "session/load")).toEqual([]);
    const kinds = next.sent.map((m) => m.params?.update?.sessionUpdate ?? "response");
    expect(kinds).toEqual(["user_message_chunk", "agent_message_chunk", "tool_call", "response"]);
    // The user's text is there though the agent never echoed it, and chunks are merged
    expect(next.sent[0]?.params.update.content).toEqual({ type: "text", text: "hello" });
    expect(next.sent[1]?.params.update.content.text).toBe("Hi there");
    expect(next.sent[3]).toMatchObject({
      id: 0,
      result: {
        modes: { currentModeId: "ask" },
        _meta: { [HUB_META_KEY]: { turn: { inFlight: true } } },
      },
    });
  });

  test("chunks of different kinds, or with different metadata, are not merged", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    child.say(update("s1", "thinking", "agent_thought_chunk"));
    child.say(update("s1", "answer"));
    child.say({
      method: "session/update",
      params: {
        sessionId: "s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "m2",
          content: { type: "text", text: "second" },
        },
      },
    });
    conn.close();
    const next = new FakeSocket();
    send(hub.connect(next, "tab-1"), {
      id: 0,
      method: "session/load",
      params: { sessionId: "s1" },
    });
    expect(next.sent.slice(0, -1).map((m) => m.params.update.content.text)).toEqual([
      "thinking",
      "answer",
      "second",
    ]);
  });

  test("a session the hub does not hold is loaded by the agent, and what it replays is kept", () => {
    const { hub, children } = setup();
    const socket = new FakeSocket();
    const conn = hub.connect(socket, "tab-1");
    const child = children[0] as FakeChild;
    send(conn, { id: 1, method: "session/load", params: { sessionId: "old", cwd: "/w" } });
    const forwarded = child.request("session/load");
    expect(forwarded?.params.sessionId).toBe("old");

    child.say(update("old", "earlier"));
    child.say({ id: forwarded?.id, result: { modes: null } });
    expect(socket.response(1)).toBeDefined();
    conn.close();

    // Reloaded again: now the hub has it
    const next = new FakeSocket();
    send(hub.connect(next, "tab-1"), {
      id: 0,
      method: "session/load",
      params: { sessionId: "old" },
    });
    expect(child.received.filter((m) => m.method === "session/load")).toHaveLength(1);
    expect(next.sent[0]?.params.update.content.text).toBe("earlier");
  });

  test("past the replay limit a session is loaded by the agent again", () => {
    const { hub, children } = setup({ maxReplayBytes: 300 });
    const { conn, child } = session(hub, children);
    for (let i = 0; i < 20; i++) {
      child.say({
        method: "session/update",
        params: {
          sessionId: "s1",
          update: { sessionUpdate: "tool_call", toolCallId: `t${i}`, title: "x".repeat(40) },
        },
      });
    }
    expect(hub.status().clients[0]?.sessions[0]).toMatchObject({
      replayable: false,
      bufferedUpdates: 0,
    });
    conn.close();
    send(hub.connect(new FakeSocket(), "tab-1"), {
      id: 0,
      method: "session/load",
      params: { sessionId: "s1" },
    });
    expect(child.received.filter((m) => m.method === "session/load")).toHaveLength(1);
  });

  test("closing or deleting a session drops what the hub kept of it", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    send(conn, { id: 3, method: "session/close", params: { sessionId: "s1" } });
    child.say({ id: child.request("session/close")?.id, result: {} });
    expect(hub.status().clients[0]?.sessions).toEqual([]);
  });

  test("config changes are reflected in what a later load answers", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    send(conn, {
      id: 3,
      method: "session/set_config_option",
      params: { sessionId: "s1", configId: "model", value: "b" },
    });
    child.say({
      id: child.request("session/set_config_option")?.id,
      result: { configOptions: [{ id: "model", currentValue: "b" }] },
    });
    conn.close();

    const next = new FakeSocket();
    send(hub.connect(next, "tab-1"), {
      id: 0,
      method: "session/load",
      params: { sessionId: "s1" },
    });
    expect(next.response(0)?.result.configOptions).toEqual([{ id: "model", currentValue: "b" }]);
  });
});

describe("turns that finish without a page", () => {
  const prompt = (conn: { message(t: string): void }) =>
    send(conn, {
      id: 2,
      method: "session/prompt",
      params: { sessionId: "s1", prompt: [{ type: "text", text: "go" }] },
    });

  test("the page that asked still gets its answer the usual way", () => {
    const { hub, children } = setup();
    const { socket, conn, child } = session(hub, children);
    prompt(conn);
    child.say({
      id: child.request("session/prompt")?.id,
      result: { stopReason: "end_turn", usage: { totalTokens: 5 } },
    });
    expect(socket.response(2)).toMatchObject({
      result: { stopReason: "end_turn", usage: { totalTokens: 5 } },
    });
    expect(hub.status().clients[0]?.sessions[0]?.turn).toBeNull();
  });

  test("await_turn on an idle session answers at once", () => {
    const { hub, children } = setup();
    const { socket, conn } = session(hub, children);
    send(conn, { id: 4, method: AWAIT_TURN_METHOD, params: { sessionId: "s1" } });
    expect(socket.response(4)).toMatchObject({ result: { turn: false } });
  });

  test("a re-attached page waits for the turn that is still running, then gets its outcome", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    prompt(conn);
    conn.close();

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 0, method: "session/load", params: { sessionId: "s1" } });
    expect(next.response(0)?.result._meta[HUB_META_KEY].turn.inFlight).toBe(true);

    send(nextConn, { id: 1, method: AWAIT_TURN_METHOD, params: { sessionId: "s1" } });
    expect(next.response(1)).toBeUndefined();

    child.say({
      id: child.request("session/prompt")?.id,
      result: { stopReason: "end_turn", usage: { totalTokens: 9 } },
    });
    expect(next.response(1)).toMatchObject({
      result: { turn: true, stopReason: "end_turn", usage: { totalTokens: 9 } },
    });
  });

  test("a turn that ended while nobody was attached is kept for the page that comes back", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    prompt(conn);
    conn.close();
    child.say({
      id: child.request("session/prompt")?.id,
      result: { stopReason: "end_turn", _meta: { cost: 1 } },
    });

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 0, method: "session/load", params: { sessionId: "s1" } });
    expect(next.response(0)?.result._meta[HUB_META_KEY].turn).toMatchObject({ inFlight: false });

    send(nextConn, { id: 1, method: AWAIT_TURN_METHOD, params: { sessionId: "s1" } });
    expect(next.response(1)).toMatchObject({
      result: { turn: true, stopReason: "end_turn", _meta: { cost: 1 } },
    });

    // Once handed over, it is not handed over again
    send(nextConn, { id: 2, method: AWAIT_TURN_METHOD, params: { sessionId: "s1" } });
    expect(next.response(2)).toMatchObject({ result: { turn: false } });
  });

  test("a failed turn's error is part of the outcome", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    prompt(conn);
    conn.close();
    child.say({
      id: child.request("session/prompt")?.id,
      error: { code: -32000, message: "boom" },
    });

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 1, method: AWAIT_TURN_METHOD, params: { sessionId: "s1" } });
    expect(next.response(1)).toMatchObject({ result: { turn: true, error: { message: "boom" } } });
  });
});

describe("requests from the agent to the client", () => {
  const permission = {
    id: 77,
    method: "session/request_permission",
    params: { sessionId: "s1", toolCall: {}, options: [] },
  };

  test("go to the attached page, and its answer goes back with the agent's own id", () => {
    const { hub, children } = setup();
    const { socket, conn, child } = session(hub, children);
    child.say(permission);
    expect(socket.sent.at(-1)).toMatchObject({ id: 77, method: "session/request_permission" });
    send(conn, { id: 77, result: { outcome: { outcome: "selected", optionId: "allow" } } });
    expect(child.received.at(-1)).toMatchObject({
      id: 77,
      result: { outcome: { optionId: "allow" } },
    });
    expect(hub.status().clients[0]?.pendingAgentRequests).toBe(0);
  });

  test("with no page attached they wait, and are handed over when the session is loaded", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    conn.close();
    child.say(permission);
    expect(hub.status().clients[0]?.pendingAgentRequests).toBe(1);

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    expect(next.byMethod("session/request_permission")).toEqual([]);
    send(nextConn, { id: 0, method: "session/load", params: { sessionId: "s1" } });
    expect(next.sent.at(-1)).toMatchObject({ id: 77, method: "session/request_permission" });
  });

  test("one the old page was shown but never answered is shown to the new page again", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    child.say(permission);
    conn.close();

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    send(nextConn, { id: 0, method: "session/load", params: { sessionId: "s1" } });
    expect(next.byMethod("session/request_permission")).toHaveLength(1);
  });

  test("a request about no session is handed over as soon as a page attaches", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    conn.close();
    child.say({ id: 5, method: "fs/read_text_file", params: { path: "/x" } });
    const next = new FakeSocket();
    hub.connect(next, "tab-1");
    expect(next.sent).toEqual([
      { jsonrpc: "2.0", id: 5, method: "fs/read_text_file", params: { path: "/x" } },
    ]);
  });
});

describe("notifications", () => {
  test("session/cancel and other notifications reach the agent unchanged", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    send(conn, { method: "session/cancel", params: { sessionId: "s1" } });
    expect(child.received.at(-1)).toEqual({
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId: "s1" },
    });
  });

  test("a re-attached page is sent a running session's updates only once it has asked about it", () => {
    const { hub, children } = setup();
    const { conn, child } = session(hub, children);
    send(conn, { id: 2, method: "session/prompt", params: { sessionId: "s1", prompt: [] } });
    child.say(update("s1", "one "));
    conn.close();

    const next = new FakeSocket();
    const nextConn = hub.connect(next, "tab-1");
    child.say(update("s1", "two "));
    // It has not loaded the session: nothing yet, or its load's replay would repeat this
    expect(next.byMethod("session/update")).toEqual([]);

    send(nextConn, { id: 0, method: "session/load", params: { sessionId: "s1" } });
    child.say(update("s1", "three"));
    expect(next.byMethod("session/update").map((m) => m.params.update.content.text)).toEqual([
      "one two ",
      "three",
    ]);
  });

  test("a session the hub has never seen is streamed to the page that is attached", () => {
    const { hub, children } = setup();
    const socket = new FakeSocket();
    hub.connect(socket, "tab-1");
    (children[0] as FakeChild).say(update("brand-new", "hello"));
    expect(socket.byMethod("session/update")).toHaveLength(1);
  });

  test("updates stream to the attached page as they arrive, and are kept when there is none", () => {
    const { hub, children } = setup();
    const { socket, conn, child } = session(hub, children);
    child.say(update("s1", "live"));
    expect(socket.byMethod("session/update")).toHaveLength(1);
    conn.close();
    child.say(update("s1", " more"));
    expect(socket.byMethod("session/update")).toHaveLength(1);
    expect(hub.status().clients[0]?.sessions[0]?.bufferedUpdates).toBe(1);
  });
});

describe("tracing (what stdio-to-ws printed)", () => {
  function traced() {
    const trace: Array<[string, string, Msg]> = [];
    const logs: string[] = [];
    const made = setup({
      log: (line) => logs.push(line),
      trace: (direction, connection, text) => trace.push([direction, connection, JSON.parse(text)]),
    });
    return { ...made, trace, logs };
  }

  test("a persistent client's traffic is traced both ways, under its id's first characters", () => {
    const { hub, children, trace } = traced();
    const { conn, child } = session(hub, children, "8195d897-268b-4c2a");
    send(conn, { id: 2, method: "session/prompt", params: { sessionId: "s1", prompt: [] } });
    child.say(update("s1", "working"));

    const methods = trace.map(([direction, connection, message]) => [
      direction,
      connection,
      message.method ?? "response",
    ]);
    expect(methods).toEqual([
      ["to-agent", "8195d897", "initialize"],
      ["from-agent", "8195d897", "response"],
      ["to-agent", "8195d897", "session/new"],
      ["from-agent", "8195d897", "response"],
      ["to-agent", "8195d897", "session/prompt"],
      ["from-agent", "8195d897", "session/update"],
    ]);
    // The agent still gets and gives exactly what it did without a trace
    expect(child.request("session/prompt")?.params.sessionId).toBe("s1");
  });

  test("an agent's work is traced while no page is attached", () => {
    const { hub, children, trace } = traced();
    const { conn, child } = session(hub, children);
    conn.close();
    trace.length = 0;
    child.say(update("s1", "still working"));
    expect(trace).toHaveLength(1);
    expect(trace[0]?.[0]).toBe("from-agent");
  });

  test("connections without a client id are numbered, traced and logged", () => {
    const { hub, children, trace, logs } = traced();
    const first = new FakeSocket();
    const conn = hub.connect(first, null);
    hub.connect(new FakeSocket(), null);
    send(conn, { id: 1, method: "initialize", params: {} });
    children[0]?.say({ id: 1, result: { protocolVersion: 1 } });

    expect(trace.map(([direction, connection]) => [direction, connection])).toEqual([
      ["to-agent", "#1"],
      ["from-agent", "#1"],
    ]);
    expect(first.response(1)).toBeDefined();
    conn.close();
    expect(logs).toEqual([
      "connection #1 opened (pid 100)",
      "connection #2 opened (pid 101)",
      "connection #1 closed",
    ]);
    expect(children[0]?.killed).toBe(true);
  });

  test("requests the hub answers itself are logged, since nothing reaches the agent", () => {
    const { hub, children, trace, logs } = traced();
    const { conn, child } = session(hub, children);
    child.say(update("s1", "one"));
    conn.close();

    const socket = new FakeSocket();
    const again = hub.connect(socket, "tab-1");
    trace.length = 0;
    logs.length = 0;
    send(again, { id: 5, method: "initialize", params: { protocolVersion: 1 } });
    send(again, { id: 6, method: "session/load", params: { sessionId: "s1", cwd: "/w" } });

    expect(trace).toEqual([]);
    expect(logs).toEqual([
      "client tab-1: answered initialize from the agent's first answer",
      "client tab-1: answered session/load of s1 from the hub's copy (1 updates)",
    ]);
    expect(socket.response(6)).toBeDefined();
  });
});

describe("guarded connections", () => {
  const teams = { origin: "agents-teams" as const, label: "geo" };

  test("a tagged pipe is listed with its agent's pid; an untagged one is not", () => {
    const { hub, children } = setup();
    hub.connect(new FakeSocket(), null, teams);
    hub.connect(new FakeSocket(), null);
    expect(hub.guarded()).toEqual([
      {
        connection: "#1",
        origin: "agents-teams",
        label: "geo",
        pid: children[0]?.pid,
        startedAt: expect.any(Number),
        sessionId: null,
        turnActive: false,
      },
    ]);
    expect(hub.status().guarded).toHaveLength(1);
  });

  test("a pipe's prompt is followed: its session, and whether it is still running", () => {
    const { hub, children } = setup();
    const conn = hub.connect(new FakeSocket(), null, teams);
    const child = children[0] as FakeChild;
    send(conn, { id: 7, method: "session/prompt", params: { sessionId: "s9", prompt: [] } });
    expect(hub.guarded()[0]).toMatchObject({ sessionId: "s9", turnActive: true });
    // an update, or a request of the agent's own, doesn't end it
    child.say(update("s9", "working"));
    child.say({ id: 7, method: "session/request_permission", params: {} });
    expect(hub.guarded()[0]?.turnActive).toBe(true);
    child.say({ id: 7, result: { stopReason: "end_turn" } });
    expect(hub.guarded()[0]).toMatchObject({ sessionId: "s9", turnActive: false });
  });

  test("a closed pipe, or one whose agent exited, is no longer listed", () => {
    const { hub, children } = setup();
    const conn = hub.connect(new FakeSocket(), null, teams);
    hub.connect(new FakeSocket(), null, teams);
    conn.close();
    expect(hub.guarded().map((g) => g.connection)).toEqual(["#2"]);
    children[1]?.exit();
    expect(hub.guarded()).toEqual([]);
  });

  test("the hub's own guard covers every connection, persistent ones included", () => {
    const { hub, children } = setup({ guard: "software-factory" });
    hub.connect(new FakeSocket(), null);
    const { conn } = session(hub, children, "page-abcdef123");
    expect(hub.guarded()).toMatchObject([
      { connection: "#1", origin: "software-factory", label: "#1" },
      {
        connection: "page-abcdef123",
        origin: "software-factory",
        label: "page-abc",
        sessionId: "s1",
        turnActive: false,
      },
    ]);
    send(conn, { id: 2, method: "session/prompt", params: { sessionId: "s1", prompt: [] } });
    expect(hub.guarded()[1]).toMatchObject({ sessionId: "s1", turnActive: true });
  });

  test("without a guard of its own, a persistent page isn't guarded", () => {
    const { hub, children } = setup();
    session(hub, children);
    expect(hub.guarded()).toEqual([]);
  });
});
