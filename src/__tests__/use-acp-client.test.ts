import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useAcpClient } from "../hooks/use-acp-client.js";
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

  constructor(public url: string) {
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
