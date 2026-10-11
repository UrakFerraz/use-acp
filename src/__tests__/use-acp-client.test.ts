import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useAcpClient } from "../hooks/use-acp-client.js";
import type { ObservabilityRecord } from "../observability.js";
import { useAcpStore } from "../state/atoms.js";
import type { SessionId } from "../state/types.js";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessage: ((event: unknown) => void) | null = null;
  readyState = 0;
  sent: string[] = [];

  private listeners: Map<string, Set<(event: unknown) => void>> = new Map();

  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event: unknown) {
    const handler = (this as unknown as Record<string, unknown>)[`on${type}`];
    if (typeof handler === "function") {
      handler(event);
    }
    const set = this.listeners.get(type);
    if (set) {
      for (const listener of Array.from(set)) {
        listener(event);
      }
    }
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.dispatch("open", { type: "open" });
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
    queueMicrotask(() => this.dispatch("close", { type: "close" }));
  }

  fail() {
    this.dispatch("error", { type: "error" });
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatch("close", { type: "close" });
  }

  send(data: unknown) {
    let str: string;
    if (typeof data === "string") {
      str = data;
    } else if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
      str = new TextDecoder().decode(data as ArrayBufferView);
    } else {
      str = Buffer.from(data as Uint8Array).toString("utf8");
    }
    this.sent.push(str);
  }

  receiveMessage(data: unknown) {
    const str = typeof data === "string" ? data : JSON.stringify(data);
    this.dispatch("message", { data: str });
  }
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  FakeWebSocket.instances = [];
  useAcpStore.setState({
    connections: {},
    activeConnectionUrl: null,
    activeSessionId: null,
    notifications: {},
    sessionModes: {},
    sessionConfigOptions: {},
    sessionUsage: {},
    turnUsages: {},
    turnTimings: {},
  });
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function flush() {
  await act(async () => {
    await vi.runAllTimersAsync();
  });
}

function renderHook<P, R>(hook: (props: P) => R, initialProps: P) {
  const result: { current: R } = {} as { current: R };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  function TestComponent({ props }: { props: P }) {
    result.current = hook(props);
    return null;
  }

  act(() => {
    root.render(createElement(TestComponent, { props: initialProps }));
  });

  return {
    result,
    rerender: async (newProps: P) => {
      await act(async () => {
        root.render(createElement(TestComponent, { props: newProps }));
      });
      await flush();
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      await flush();
      container.remove();
    },
  };
}

describe("useAcpClient keepAlive", () => {
  test("without keepAlive, changing wsUrl closes the old socket", async () => {
    const { rerender, unmount } = renderHook(
      (props) => useAcpClient({ wsUrl: props.url, keepAlive: false }),
      { url: "ws://localhost:3003" },
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    expect(ws1?.readyState).toBe(FakeWebSocket.OPEN);

    // Change url
    await rerender({ url: "ws://localhost:3006" });

    expect(ws1?.readyState).toBe(FakeWebSocket.CLOSED);
    await unmount();
  });

  test("with keepAlive, changing wsUrl leaves old socket open and restores session on return", async () => {
    const { result, rerender, unmount } = renderHook(
      (props) => useAcpClient({ wsUrl: props.url, keepAlive: true }),
      { url: "ws://localhost:3003" },
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    const agent1 = result.current.agent;
    expect(agent1).toBeDefined();

    // Set active session on ws1
    await act(async () => {
      result.current.setActiveSessionId("session-1" as SessionId);
    });
    expect(result.current.activeSessionId).toBe("session-1");

    // Switch to ws2
    await rerender({ url: "ws://localhost:3006" });

    expect(ws1?.readyState).toBe(FakeWebSocket.OPEN);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const ws2 = FakeWebSocket.instances[1];
    await act(async () => {
      ws2?.open();
    });
    await flush();

    expect(result.current.activeSessionId).toBeNull();
    const agent2 = result.current.agent;
    expect(agent2).not.toBe(agent1);

    // Set active session on ws2
    await act(async () => {
      result.current.setActiveSessionId("session-2" as SessionId);
    });

    // Switch back to ws1
    await rerender({ url: "ws://localhost:3003" });

    // Reuses the same socket and agent, and restores activeSessionId
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(result.current.agent).toBe(agent1);
    expect(result.current.activeSessionId).toBe("session-1");

    await unmount();
  });

  test("a background URL's session/update and errors land in its own session bucket", async () => {
    const { result, rerender, unmount } = renderHook(
      (props) => useAcpClient({ wsUrl: props.url, keepAlive: true }),
      { url: "ws://localhost:3003" },
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    // Start prompt on ws1 to register lastSessionId = "sess-1"
    await act(async () => {
      result.current.agent
        ?.prompt({
          sessionId: "sess-1",
          prompt: [{ type: "text", text: "hello from 1" }],
        })
        .catch(() => {});
    });
    await flush();

    // Switch to ws2
    await rerender({ url: "ws://localhost:3006" });
    const ws2 = FakeWebSocket.instances[1];
    await act(async () => {
      ws2?.open();
    });
    await flush();

    // ws2 has active session "sess-2"
    await act(async () => {
      result.current.agent
        ?.prompt({
          sessionId: "sess-2",
          prompt: [{ type: "text", text: "hello from 2" }],
        })
        .catch(() => {});
    });
    await flush();

    // Now ws1 (in background) receives session update
    await act(async () => {
      ws1?.receiveMessage({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "sess-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "chunk from background" },
          },
        },
      });
    });
    await flush();

    const state = useAcpStore.getState();
    const s1Notifs = state.notifications["sess-1" as SessionId];
    const s2Notifs = state.notifications["sess-2" as SessionId];
    expect(
      s1Notifs?.some(
        (n) =>
          n.type === "session_notification" &&
          (n.data as { update?: { content?: { text?: string } } })?.update?.content?.text ===
            "chunk from background",
      ),
    ).toBe(true);
    expect(
      s2Notifs?.some(
        (n) =>
          n.type === "session_notification" &&
          (n.data as { update?: { content?: { text?: string } } })?.update?.content?.text ===
            "chunk from background",
      ),
    ).toBe(false);

    // Now ws1 encounters an error
    await act(async () => {
      ws1?.dispatch("error", new Error("agent crashed"));
    });
    await flush();

    const s1Errors = useAcpStore
      .getState()
      .notifications["sess-1" as SessionId]?.filter((n) => n.type === "error");
    const s2Errors = useAcpStore
      .getState()
      .notifications["sess-2" as SessionId]?.filter((n) => n.type === "error");
    expect(s1Errors?.length).toBeGreaterThanOrEqual(1);
    expect(s2Errors?.length ?? 0).toBe(0);

    await unmount();
  });

  test("a background permission request appears in pendingPermissionUrls and resolves against its client", async () => {
    const { result, rerender, unmount } = renderHook(
      (props) => useAcpClient({ wsUrl: props.url, keepAlive: true }),
      { url: "ws://localhost:3003" },
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    // Switch to ws2
    await rerender({ url: "ws://localhost:3006" });
    const ws2 = FakeWebSocket.instances[1];
    await act(async () => {
      ws2?.open();
    });
    await flush();

    // ws1 (background) sends session/request_permission
    await act(async () => {
      ws1?.receiveMessage({
        jsonrpc: "2.0",
        id: 99,
        method: "session/request_permission",
        params: {
          sessionId: "sess-1",
          toolCall: { toolCallId: "tc-1" },
          options: [{ optionId: "opt-1", name: "Allow", kind: "allow_once" }],
        },
      });
    });
    await flush();

    // Foreground (ws2) pendingPermission is NOT replaced
    expect(result.current.pendingPermission).toBeNull();
    expect(result.current.pendingPermissionUrls).toEqual(["ws://localhost:3003"]);

    // Switch back to ws1
    await rerender({ url: "ws://localhost:3003" });

    // Now pendingPermission is restored for ws1
    expect(result.current.pendingPermission).not.toBeNull();

    // Resolve permission
    await act(async () => {
      result.current.resolvePermission({
        outcome: { outcome: "approved", optionId: "opt-1" },
      });
    });
    await flush();

    // Resolved on ws1
    expect(result.current.pendingPermission).toBeNull();
    expect(result.current.pendingPermissionUrls).toEqual([]);
    const responseMsg = ws1?.sent.find(
      (msg) => msg.includes('"id":99') || msg.includes('"id": 99'),
    );
    expect(responseMsg).toBeDefined();

    await unmount();
  });

  test("on_rpc_error for a prompt closes the turn on params.sessionId", async () => {
    const { result, unmount } = renderHook(
      () => useAcpClient({ wsUrl: "ws://localhost:3003", keepAlive: true }),
      {},
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    const agent = result.current.agent;
    expect(agent).toBeDefined();
    let promptError: unknown = null;
    const promptPromise = agent
      ?.prompt({
        sessionId: "sess-1",
        prompt: [{ type: "text", text: "fail please" }],
      })
      .catch((err) => {
        promptError = err;
      });

    // Turn is started
    expect(useAcpStore.getState().turnTimings["sess-1" as SessionId]?.[0]?.endedAt).toBeUndefined();

    // Wait for prompt request to be sent to ws1
    await flush();

    const lastRaw = ws1?.sent[ws1.sent.length - 1];
    const lastMsg = lastRaw ? JSON.parse(lastRaw) : {};
    await act(async () => {
      ws1?.receiveMessage({
        jsonrpc: "2.0",
        id: lastMsg.id,
        error: { code: -32603, message: "Prompt failed" },
      });
    });
    await flush();

    await promptPromise;
    expect(promptError).toBeDefined();
    expect((promptError as Error).message).toBe("Prompt failed");

    // Turn timing is closed with error
    const timings = useAcpStore.getState().turnTimings["sess-1" as SessionId];
    expect(timings?.[0]?.endedAt).toBeDefined();
    expect(timings?.[0]?.error).toBe("Prompt failed");

    await unmount();
  });

  test("dropping a background connection ends open turns with an error and removes from liveConnectionUrls", async () => {
    const { result, rerender, unmount } = renderHook(
      (props) => useAcpClient({ wsUrl: props.url, keepAlive: true }),
      { url: "ws://localhost:3003" },
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    // Start turn on ws1
    await act(async () => {
      result.current.agent
        ?.prompt({
          sessionId: "sess-1",
          prompt: [{ type: "text", text: "slow prompt" }],
        })
        .catch(() => {});
    });
    await flush();

    expect(result.current.liveConnectionUrls).toContain("ws://localhost:3003");
    expect(useAcpStore.getState().turnTimings["sess-1" as SessionId]?.[0]?.endedAt).toBeUndefined();

    // Switch to ws2
    await rerender({ url: "ws://localhost:3006" });
    const ws2 = FakeWebSocket.instances[1];
    await act(async () => {
      ws2?.open();
    });
    await flush();

    expect(result.current.liveConnectionUrls).toEqual([
      "ws://localhost:3003",
      "ws://localhost:3006",
    ]);

    // Established socket ws1 closes
    await act(async () => {
      ws1?.close();
    });
    await flush();

    // Open turn on sess-1 ended with error
    const timings = useAcpStore.getState().turnTimings["sess-1" as SessionId];
    expect(timings?.[0]?.endedAt).toBeDefined();
    expect(timings?.[0]?.error).toBe("Connection to the agent closed");
    expect(result.current.liveConnectionUrls).toEqual(["ws://localhost:3006"]);

    await unmount();
  });

  test("disconnect(url) closes only that URL and unmount closes all", async () => {
    const { result, rerender, unmount } = renderHook(
      (props) => useAcpClient({ wsUrl: props.url, keepAlive: true }),
      { url: "ws://localhost:3003" },
    );

    const ws1 = FakeWebSocket.instances[0];
    await act(async () => {
      ws1?.open();
    });
    await flush();

    await rerender({ url: "ws://localhost:3006" });
    const ws2 = FakeWebSocket.instances[1];
    await act(async () => {
      ws2?.open();
    });
    await flush();

    expect(ws1?.readyState).toBe(FakeWebSocket.OPEN);
    expect(ws2?.readyState).toBe(FakeWebSocket.OPEN);

    // Disconnect ws1 explicitly
    await act(async () => {
      result.current.disconnect("ws://localhost:3003");
    });
    await flush();

    expect(ws1?.readyState).toBe(FakeWebSocket.CLOSED);
    expect(ws2?.readyState).toBe(FakeWebSocket.OPEN);
    expect(result.current.liveConnectionUrls).toEqual(["ws://localhost:3006"]);

    // Unmount hook
    await unmount();

    expect(ws2?.readyState).toBe(FakeWebSocket.CLOSED);
  });
});

describe("useAcpClient onObservabilityRecord", () => {
  const URL = "ws://localhost:3003";
  const SESSION = "sess-obs" as SessionId;

  async function connect(onObservabilityRecord?: (record: ObservabilityRecord) => void) {
    const records: ObservabilityRecord[] = [];
    const hook = renderHook(
      () =>
        useAcpClient({
          wsUrl: URL,
          keepAlive: true,
          onObservabilityRecord: onObservabilityRecord ?? ((r) => records.push(r)),
        }),
      {},
    );
    const ws = FakeWebSocket.instances[0] as FakeWebSocket;
    await act(async () => {
      ws.open();
    });
    await flush();
    return { ...hook, ws, records };
  }

  function lastRequestId(ws: FakeWebSocket): number {
    return JSON.parse(ws.sent[ws.sent.length - 1] as string).id;
  }

  async function sendPrompt(
    result: { current: ReturnType<typeof useAcpClient> },
    ws: FakeWebSocket,
    sessionId: SessionId = SESSION,
  ) {
    const promise = result.current.agent?.prompt({
      sessionId,
      prompt: [{ type: "text", text: "hi" }],
    }) as Promise<unknown>;
    promise.catch(() => {});
    await flush();
    return { promise, id: lastRequestId(ws) };
  }

  async function respond(
    ws: FakeWebSocket,
    id: number,
    payload: { result: unknown } | { error: unknown },
  ) {
    await act(async () => {
      ws.receiveMessage({ jsonrpc: "2.0", id, ...payload });
    });
    await flush();
  }

  function modelOption(currentValue: string): SessionConfigOption {
    return {
      type: "select",
      id: "model",
      name: "Model",
      category: "model",
      currentValue,
      options: [
        { value: "model-a", name: "A" },
        { value: "model-b", name: "B" },
      ],
    } as SessionConfigOption;
  }

  function effortOption(currentValue: string): SessionConfigOption {
    return {
      type: "select",
      id: "effort",
      name: "Effort",
      category: "thought_level",
      currentValue,
      options: ["low", "medium", "high"].map((value) => ({ value, name: value })),
    } as SessionConfigOption;
  }

  test("a finished turn yields one record whose id is shared by its timing and usage", async () => {
    const { result, ws, records, unmount } = await connect();
    const { id } = await sendPrompt(result, ws);
    await respond(ws, id, {
      result: {
        stopReason: "end_turn",
        usage: { totalTokens: 30, inputTokens: 10, outputTokens: 20 },
        _meta: { note: "hello" },
      },
    });

    expect(records).toHaveLength(1);
    const record = records[0] as Extract<ObservabilityRecord, { kind: "turn" }>;
    expect(record.kind).toBe("turn");
    expect(record.sessionId).toBe(SESSION);
    expect(record.connectionUrl).toBe(URL);
    expect(record.timing.stopReason).toBe("end_turn");
    expect(record.timing.endedAt).toBeDefined();
    expect(record.usage).toEqual({ totalTokens: 30, inputTokens: 10, outputTokens: 20 });
    expect(record.meta).toEqual({ note: "hello" });

    const state = useAcpStore.getState();
    expect(state.turnTimings[SESSION]?.[0]?.id).toBe(record.id);
    expect(state.turnUsages[SESSION]?.[0]?.id).toBe(record.id);
    await unmount();
  });

  test("an aside stays out of the timeline, the turns and the records, and returns the reply", async () => {
    const { result, ws, records, unmount } = await connect();
    const chunk = (sessionUpdate: string, text: string) => ({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: SESSION,
        update: { sessionUpdate, content: { type: "text", text } },
      },
    });

    const asked = result.current.ask({
      sessionId: SESSION,
      prompt: [{ type: "text", text: "/context" }],
    });
    await flush();
    const id = lastRequestId(ws);
    expect(JSON.parse(ws.sent[ws.sent.length - 1] as string).method).toBe("session/prompt");

    // A second prompt of either kind has to wait its turn
    await expect(
      result.current.ask({ sessionId: SESSION, prompt: [{ type: "text", text: "/context" }] }),
    ).rejects.toThrow("already running");

    await act(async () => {
      ws.receiveMessage(chunk("agent_message_chunk", "## Context "));
      ws.receiveMessage(chunk("agent_thought_chunk", "thinking"));
      ws.receiveMessage(chunk("agent_message_chunk", "Usage"));
      // Not part of the exchange: the agent's window is real news
      ws.receiveMessage({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: SESSION,
          update: { sessionUpdate: "usage_update", used: 5, size: 10 },
        },
      });
    });
    await respond(ws, id, {
      result: {
        stopReason: "end_turn",
        usage: { totalTokens: 0, inputTokens: 0, outputTokens: 0 },
      },
    });

    await expect(asked).resolves.toMatchObject({
      text: "## Context Usage",
      response: { stopReason: "end_turn" },
    });
    const state = useAcpStore.getState();
    expect(state.turnTimings[SESSION] ?? []).toEqual([]);
    expect(state.turnUsages[SESSION] ?? []).toEqual([]);
    expect((state.notifications[SESSION] ?? []).map((n) => n.type)).toEqual([
      "session_notification",
    ]);
    expect(state.sessionUsage[SESSION]).toMatchObject({ used: 5, size: 10 });
    expect(records.map((r) => r.kind)).toEqual(["context"]);

    // Over: the next message is the conversation's again
    await act(async () => {
      ws.receiveMessage(chunk("agent_message_chunk", "hello"));
    });
    expect(useAcpStore.getState().notifications[SESSION]).toHaveLength(2);
    await unmount();
  });

  test("an aside is refused while a turn runs, and frees the session when it fails", async () => {
    const { result, ws, unmount } = await connect();
    const { id } = await sendPrompt(result, ws);
    const ask = () =>
      result.current.ask({ sessionId: SESSION, prompt: [{ type: "text", text: "/context" }] });
    await expect(ask()).rejects.toThrow("already running");
    await respond(ws, id, { result: { stopReason: "end_turn" } });

    const failed = ask();
    failed.catch(() => {});
    await flush();
    await respond(ws, lastRequestId(ws), { error: { code: -32603, message: "nope" } });
    await expect(failed).rejects.toBeDefined();
    // One turn, the real one: the failed aside ended none and recorded no error
    expect(useAcpStore.getState().turnTimings[SESSION]).toHaveLength(1);
    expect(useAcpStore.getState().turnTimings[SESSION]?.[0]?.error).toBeUndefined();

    const again = ask();
    await flush();
    await respond(ws, lastRequestId(ws), { result: { stopReason: "end_turn" } });
    await expect(again).resolves.toMatchObject({ text: "" });
    await unmount();
  });

  test("a turn from an agent that reports no usage is still recorded, with null usage", async () => {
    const { result, ws, records, unmount } = await connect();
    const { id } = await sendPrompt(result, ws);
    await respond(ws, id, { result: { stopReason: "end_turn" } });

    expect(records).toHaveLength(1);
    expect((records[0] as { usage: unknown }).usage).toBeNull();
    expect((records[0] as { meta: unknown }).meta).toBeNull();
    expect(useAcpStore.getState().turnUsages[SESSION]).toBeUndefined();
    await unmount();
  });

  test("a usage block that fails validation is dropped rather than recorded", async () => {
    const { result, ws, records, unmount } = await connect();
    const { id } = await sendPrompt(result, ws);
    await respond(ws, id, {
      result: {
        stopReason: "end_turn",
        usage: { totalTokens: "lots", inputTokens: 1, outputTokens: 1 },
      },
    });
    expect((records[0] as { usage: unknown }).usage).toBeNull();
    await unmount();
  });

  test("a failed prompt is recorded with its error", async () => {
    const { result, ws, records, unmount } = await connect();
    const { id } = await sendPrompt(result, ws);
    await respond(ws, id, { error: { code: -32603, message: "Prompt failed" } });

    expect(records).toHaveLength(1);
    const timing = (records[0] as Extract<ObservabilityRecord, { kind: "turn" }>).timing;
    expect(timing.error).toBe("Prompt failed");
    expect(timing.stopReason).toBeUndefined();
    await unmount();
  });

  test("a failed request other than the prompt does not end the turn", async () => {
    const { result, ws, records, unmount } = await connect();
    const prompt = await sendPrompt(result, ws);

    const modeCall = result.current.agent?.setSessionMode?.({ sessionId: SESSION, modeId: "plan" });
    modeCall?.catch(() => {});
    await flush();
    await respond(ws, lastRequestId(ws), { error: { code: -32603, message: "no such mode" } });

    expect(records).toHaveLength(0);
    expect(useAcpStore.getState().turnTimings[SESSION]?.[0]?.endedAt).toBeUndefined();

    await respond(ws, prompt.id, { result: { stopReason: "end_turn" } });
    expect(records).toHaveLength(1);
    expect(
      (records[0] as Extract<ObservabilityRecord, { kind: "turn" }>).timing.error,
    ).toBeUndefined();
    await unmount();
  });

  test("a dropped socket records the open turn once, as an error", async () => {
    const { result, ws, records, unmount } = await connect();
    await sendPrompt(result, ws);

    await act(async () => {
      ws.fail();
    });
    await flush();

    expect(records).toHaveLength(1);
    expect((records[0] as Extract<ObservabilityRecord, { kind: "turn" }>).timing.error).toMatch(
      /closed/i,
    );
    await unmount();
  });

  test("a turn still open when the next prompt is sent is recorded as interrupted", async () => {
    const { result, ws, records, unmount } = await connect();
    await sendPrompt(result, ws);
    const second = await sendPrompt(result, ws);

    expect(records).toHaveLength(1);
    const first = (records[0] as Extract<ObservabilityRecord, { kind: "turn" }>).timing;
    expect(first.interrupted).toBe(true);

    await respond(ws, second.id, { result: { stopReason: "end_turn" } });
    expect(records).toHaveLength(2);
    expect(records[0]?.id).not.toBe(records[1]?.id);
    await unmount();
  });

  test("the model is the one the turn started on, not the one it ended on", async () => {
    const { result, ws, records, unmount } = await connect();
    useAcpStore.getState().setConfigOptions(SESSION, [modelOption("model-a")]);

    const { id } = await sendPrompt(result, ws);
    useAcpStore.getState().setConfigOptions(SESSION, [modelOption("model-b")]);
    await respond(ws, id, { result: { stopReason: "end_turn" } });

    expect((records[0] as { model: string | null }).model).toBe("model-a");
    await unmount();
  });

  test("the model is null when the agent has no model option", async () => {
    const { result, ws, records, unmount } = await connect();
    const { id } = await sendPrompt(result, ws);
    await respond(ws, id, { result: { stopReason: "end_turn" } });
    expect((records[0] as { model: string | null }).model).toBeNull();
    await unmount();
  });

  test("agentInfo from initialize is carried onto records", async () => {
    const { result, ws, records, unmount } = await connect();
    const init = result.current.agent?.initialize({ protocolVersion: 1, clientCapabilities: {} });
    init?.catch(() => {});
    await flush();
    await respond(ws, lastRequestId(ws), {
      result: {
        protocolVersion: 1,
        agentCapabilities: {},
        agentInfo: { name: "claude-agent-acp", version: "0.79.0" },
      },
    });

    const { id } = await sendPrompt(result, ws);
    await respond(ws, id, { result: { stopReason: "end_turn" } });
    expect((records[0] as { agentInfo: unknown }).agentInfo).toEqual({
      name: "claude-agent-acp",
      version: "0.79.0",
    });
    await unmount();
  });

  test("a throwing callback is logged and never breaks the turn", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, ws, unmount } = await connect(() => {
      throw new Error("sink is down");
    });
    const { promise, id } = await sendPrompt(result, ws);
    await respond(ws, id, {
      result: {
        stopReason: "end_turn",
        usage: { totalTokens: 3, inputTokens: 1, outputTokens: 2 },
      },
    });

    await expect(promise).resolves.toMatchObject({ stopReason: "end_turn" });
    const state = useAcpStore.getState();
    expect(state.turnTimings[SESSION]?.[0]?.endedAt).toBeDefined();
    expect(state.turnUsages[SESSION]).toHaveLength(1);
    expect(error).toHaveBeenCalledWith("[acp] onObservabilityRecord threw", expect.any(Error));
    error.mockRestore();
    await unmount();
  });

  describe("context records", () => {
    async function usageUpdate(
      ws: FakeWebSocket,
      update: { used: number; size: number; cost?: { amount: number; currency: string } },
    ) {
      await act(async () => {
        ws.receiveMessage({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: SESSION, update: { sessionUpdate: "usage_update", ...update } },
        });
      });
      await flush();
    }

    test("a repeated usage_update is recorded once", async () => {
      const { result, ws, records, unmount } = await connect();
      // The hook attributes a session to a connection once it has seen it
      await sendPrompt(result, ws);
      await usageUpdate(ws, { used: 10, size: 100 });
      await usageUpdate(ws, { used: 10, size: 100 });

      const contexts = records.filter((r) => r.kind === "context");
      expect(contexts).toHaveLength(1);
      expect(contexts[0]).toMatchObject({ sessionId: SESSION, connectionUrl: URL });
      await unmount();
    });

    test("cost is carried through an update that omits it, without creating a repeat", async () => {
      const { result, ws, records, unmount } = await connect();
      await sendPrompt(result, ws);
      await usageUpdate(ws, { used: 10, size: 100, cost: { amount: 0.5, currency: "USD" } });
      // Same numbers, cost omitted: the store keeps the cost, so nothing has changed
      await usageUpdate(ws, { used: 10, size: 100 });
      // New occupancy, cost still omitted: recorded, with the carried cost
      await usageUpdate(ws, { used: 20, size: 100 });

      const contexts = records.filter((r) => r.kind === "context") as Array<
        Extract<ObservabilityRecord, { kind: "context" }>
      >;
      expect(contexts).toHaveLength(2);
      expect(contexts[1]?.usage).toMatchObject({
        used: 20,
        cost: { amount: 0.5, currency: "USD" },
      });
      await unmount();
    });

    test("turnId is the turn in flight, else the last finished one, else null", async () => {
      const { result, ws, records, unmount } = await connect();
      await usageUpdate(ws, { used: 5, size: 100 });

      const { id } = await sendPrompt(result, ws);
      await usageUpdate(ws, { used: 10, size: 100 });
      await respond(ws, id, { result: { stopReason: "end_turn" } });
      await usageUpdate(ws, { used: 15, size: 100 });

      const turn = records.find((r) => r.kind === "turn");
      const contexts = records.filter((r) => r.kind === "context") as Array<
        Extract<ObservabilityRecord, { kind: "context" }>
      >;
      expect(turn).toBeDefined();
      expect(contexts.map((c) => c.turnId)).toEqual([null, turn?.id, turn?.id]);
      await unmount();
    });

    test("carries the session's current model and effort", async () => {
      const { result, ws, records, unmount } = await connect();
      useAcpStore
        .getState()
        .setConfigOptions(SESSION, [modelOption("model-a"), effortOption("medium")]);
      await sendPrompt(result, ws);
      await usageUpdate(ws, { used: 10, size: 100 });

      expect(records.find((r) => r.kind === "context")).toMatchObject({
        model: "model-a",
        effort: "medium",
      });
      await unmount();
    });
  });

  test("the effort is the one the turn started on, and null without a thought_level option", async () => {
    const { result, ws, records, unmount } = await connect();
    useAcpStore
      .getState()
      .setConfigOptions(SESSION, [modelOption("model-a"), effortOption("high")]);

    const first = await sendPrompt(result, ws);
    useAcpStore.getState().setConfigOptions(SESSION, [modelOption("model-a"), effortOption("low")]);
    await respond(ws, first.id, { result: { stopReason: "end_turn" } });

    useAcpStore.getState().setConfigOptions(SESSION, [modelOption("model-a")]);
    const second = await sendPrompt(result, ws);
    await respond(ws, second.id, { result: { stopReason: "end_turn" } });

    expect(records.map((r) => r.effort)).toEqual(["high", null]);
    await unmount();
  });
});

describe("useAcpClient behind a hub that keeps agents across reloads", () => {
  const URL = "ws://localhost:3003";
  const SESSION = "sess-hub" as SessionId;
  const STARTED = 1_700_000_000_000;

  async function connect(clientId?: string) {
    const records: ObservabilityRecord[] = [];
    const hook = renderHook(
      () =>
        useAcpClient({
          wsUrl: URL,
          keepAlive: true,
          clientId,
          onObservabilityRecord: (record) => records.push(record),
        }),
      {},
    );
    const ws = FakeWebSocket.instances[0] as FakeWebSocket;
    await act(async () => {
      ws.open();
    });
    await flush();
    return { ...hook, ws, records };
  }

  const requests = (ws: FakeWebSocket) => ws.sent.map((raw) => JSON.parse(raw));
  const lastRequest = (ws: FakeWebSocket) => requests(ws).at(-1);

  async function answer(ws: FakeWebSocket, id: number, result: unknown) {
    await act(async () => {
      ws.receiveMessage({ jsonrpc: "2.0", id, result });
    });
    await flush();
  }

  /** The page loads the session and the hub answers that it was mid-turn since STARTED. */
  async function loadMidTurn(
    result: { current: ReturnType<typeof useAcpClient> },
    ws: FakeWebSocket,
    inFlight = true,
  ) {
    const loading = result.current.agent?.loadSession?.({
      sessionId: SESSION,
      cwd: "/w",
      mcpServers: [],
    }) as Promise<unknown>;
    loading.catch(() => {});
    await flush();
    const load = lastRequest(ws);
    expect(load.method).toBe("session/load");
    await answer(ws, load.id, {
      _meta: { "use-acp/hub": { turn: { startedAt: STARTED, inFlight } } },
    });
    await loading;
  }

  test("a clientId is offered to the bridge as a subprotocol, and none is offered without one", async () => {
    const named = await connect("tab-7");
    expect(FakeWebSocket.instances[0]?.protocols).toEqual(["acp.client.tab-7"]);
    await named.unmount();

    FakeWebSocket.instances = [];
    const plain = await connect();
    expect(FakeWebSocket.instances[0]?.protocols).toBeUndefined();
    await plain.unmount();
  });

  test("a session loaded mid-turn reopens the turn at its real start and finishes it with the outcome", async () => {
    const { result, ws, records, unmount } = await connect("tab-1");
    await loadMidTurn(result, ws);

    // The turn is open, dated from when it began, and the hub was asked to say when it ends
    const open = useAcpStore.getState().turnTimings[SESSION]?.at(-1);
    expect(open).toMatchObject({ startedAt: STARTED });
    expect(open?.endedAt).toBeUndefined();
    const ask = lastRequest(ws);
    expect(ask).toMatchObject({ method: "_use-acp/await_turn", params: { sessionId: SESSION } });

    await answer(ws, ask.id, {
      turn: true,
      stopReason: "end_turn",
      usage: { totalTokens: 30, inputTokens: 10, outputTokens: 20 },
      _meta: { note: "done" },
    });

    const state = useAcpStore.getState();
    const done = state.turnTimings[SESSION]?.at(-1);
    expect(done).toMatchObject({ startedAt: STARTED, stopReason: "end_turn" });
    expect(done?.endedAt).toBeDefined();
    expect(state.turnUsages[SESSION]?.[0]).toMatchObject({
      id: done?.id,
      usage: { totalTokens: 30 },
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      kind: "turn",
      sessionId: SESSION,
      usage: { totalTokens: 30 },
    });
    await unmount();
  });

  test("a turn that failed while no page was attached ends with its error", async () => {
    const { result, ws, unmount } = await connect("tab-1");
    await loadMidTurn(result, ws, false);
    await answer(ws, (lastRequest(ws) as { id: number }).id, {
      turn: true,
      error: { code: -32000, message: "the agent fell over" },
    });
    expect(useAcpStore.getState().turnTimings[SESSION]?.at(-1)).toMatchObject({
      error: "the agent fell over",
    });
    await unmount();
  });

  test("a hub with no turn to report closes the one it opened", async () => {
    const { result, ws, unmount } = await connect("tab-1");
    await loadMidTurn(result, ws);
    await answer(ws, (lastRequest(ws) as { id: number }).id, { turn: false });
    expect(useAcpStore.getState().turnTimings[SESSION]?.at(-1)?.endedAt).toBeDefined();
    await unmount();
  });

  test("a plain agent's load response starts no turn and sends no extra request", async () => {
    const { result, ws, unmount } = await connect();
    const loading = result.current.agent?.loadSession?.({
      sessionId: SESSION,
      cwd: "/w",
      mcpServers: [],
    }) as Promise<unknown>;
    await flush();
    await answer(ws, (lastRequest(ws) as { id: number }).id, {});
    await loading;
    expect(useAcpStore.getState().turnTimings[SESSION] ?? []).toEqual([]);
    expect(requests(ws).filter((r) => r.method === "_use-acp/await_turn")).toEqual([]);
    await unmount();
  });
});

describe("useAcpClient when the agent's bridge comes up late", () => {
  test("a retry that connects builds the agent client, not just an open socket", async () => {
    const { result, unmount } = renderHook(
      () => useAcpClient({ wsUrl: "ws://localhost:3003", reconnectDelay: 100 }),
      {},
    );
    // The bridge isn't running yet: the first attempt fails
    await act(async () => {
      FakeWebSocket.instances[0]?.fail();
    });
    expect(result.current.agent).toBeNull();

    // It is started before the retry, which connects
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(FakeWebSocket.instances).toHaveLength(2);
    await act(async () => {
      FakeWebSocket.instances[1]?.open();
    });
    await flush();

    expect(result.current.connectionState.status).toBe("connected");
    expect(result.current.agent).not.toBeNull();
    // One socket serves it: connecting again did not open another
    expect(FakeWebSocket.instances).toHaveLength(2);
    await unmount();
  });

  test("a late bridge for an agent no longer selected connects in the background", async () => {
    const urlA = "ws://localhost:3003";
    const urlB = "ws://localhost:3006";
    const { result, rerender, unmount } = renderHook(
      (props: { url: string }) =>
        useAcpClient({ wsUrl: props.url, keepAlive: true, reconnectDelay: 100 }),
      { url: urlA },
    );
    await act(async () => {
      FakeWebSocket.instances[0]?.fail();
    });

    // The user moves on to another agent, which connects. (Rerendering runs the timers, so
    // A's retry socket now exists, still connecting.)
    await rerender({ url: urlB });
    const socketB = FakeWebSocket.instances.find((ws) => ws.url === urlB);
    await act(async () => {
      socketB?.open();
    });
    await flush();
    expect(result.current.agent).not.toBeNull();
    const agentB = result.current.agent;

    // A's retry gets through meanwhile
    const retryA = FakeWebSocket.instances.filter((ws) => ws.url === urlA).at(-1);
    await act(async () => {
      retryA?.open();
    });
    await flush();

    expect(result.current.liveConnectionUrls).toEqual(expect.arrayContaining([urlA, urlB]));
    // B stays the one on screen
    expect(result.current.agent).toBe(agentB);
    expect(useAcpStore.getState().activeConnectionUrl).toBe(urlB);
    await unmount();
  });
});
