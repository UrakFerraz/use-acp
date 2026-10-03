import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createWebSocketReadableStream } from "../components/streams.js";
import { MultiWebSocketManager, WebSocketManager } from "../connection/websocket-manager.js";

// Minimal WebSocket stand-in: tests drive open/close/error by hand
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

  private dispatch(type: string, event: unknown) {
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

  // Like the browser, closing fires the close event asynchronously
  close() {
    this.readyState = FakeWebSocket.CLOSED;
    queueMicrotask(() => this.dispatch("close", { type: "close" }));
  }

  fail() {
    this.dispatch("error", { type: "error" });
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatch("close", { type: "close" });
  }

  send() {}
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function createManager() {
  const states: string[] = [];
  const manager = new WebSocketManager({
    url: "ws://localhost:3003/message",
    onConnectionStateChange: (state) => states.push(state.status),
    onError: () => {},
    reconnectAttempts: 3,
    reconnectDelay: 100,
  });
  return { manager, states };
}

test("successfully connects, updates state, and provides streams", async () => {
  const { manager, states } = createManager();
  const connecting = manager.connect();

  expect(states).toEqual(["connecting"]);
  expect(manager.getConnectionState()).toBe("connecting");
  expect(FakeWebSocket.instances[0]?.url).toBe("ws://localhost:3003/message");

  FakeWebSocket.instances[0]?.open();
  const streams = await connecting;

  expect(states).toEqual(["connecting", "connected"]);
  expect(manager.getConnectionState()).toBe("connected");
  expect(streams.readable).toBeDefined();
  expect(streams.writable).toBeDefined();
  expect(manager.getStreams()?.readable).toBe(streams.readable);
  expect(manager.getStreams()?.writable).toBe(streams.writable);

  manager.disconnect();
  expect(manager.getConnectionState()).toBe("disconnected");
  expect(manager.getStreams()).toBeNull();
});

test("MultiWebSocketManager connects and manages active connections", async () => {
  const states: { state: string; url: string }[] = [];
  const multi = new MultiWebSocketManager({
    onConnectionStateChange: (state, url) => states.push({ state: state.status, url }),
    onError: () => {},
  });

  const connecting = multi.connect("ws://localhost:3003/message");
  expect(multi.getCurrentUrl()).toBe("ws://localhost:3003/message");
  expect(multi.getConnectionState()).toBe("connecting");

  FakeWebSocket.instances[0]?.open();
  const streams = await connecting;

  expect(multi.getConnectionState()).toBe("connected");
  expect(multi.getActiveConnections()).toEqual(["ws://localhost:3003/message"]);
  expect(streams.readable).toBeDefined();

  multi.disconnect();
  expect(multi.getConnectionState()).toBe("disconnected");
  expect(multi.getCurrentUrl()).toBeNull();
  expect(multi.getActiveConnections()).toEqual([]);
});

test("disconnect() does not trigger a reconnect when the close event arrives later", async () => {
  const { manager } = createManager();
  const connecting = manager.connect();
  FakeWebSocket.instances[0]?.open();
  await connecting;

  manager.disconnect();
  await vi.runAllTimersAsync();

  expect(FakeWebSocket.instances).toHaveLength(1);
});

test("disconnect() while still connecting stops retrying", async () => {
  const { manager } = createManager();
  const connecting = manager.connect().catch(() => {});

  manager.disconnect();
  FakeWebSocket.instances[0]?.fail();
  await connecting;
  await vi.runAllTimersAsync();

  expect(FakeWebSocket.instances).toHaveLength(1);
});

test("a failed connection attempt is still retried", async () => {
  const { manager } = createManager();
  const connecting = manager.connect().catch(() => {});

  FakeWebSocket.instances[0]?.fail();
  await connecting;
  await vi.advanceTimersByTimeAsync(100);

  expect(FakeWebSocket.instances).toHaveLength(2);
  manager.disconnect();
});

test("retrying stops once reconnectAttempts is exhausted", async () => {
  const { manager } = createManager();
  const connecting = manager.connect().catch(() => {});

  FakeWebSocket.instances[0]?.fail();
  await connecting;

  // three retries are allowed; each one fails as soon as it is scheduled
  for (let attempt = 1; attempt <= 3; attempt++) {
    await vi.advanceTimersByTimeAsync(100);
    expect(FakeWebSocket.instances).toHaveLength(attempt + 1);
    FakeWebSocket.instances[attempt]?.fail();
  }

  await vi.runAllTimersAsync();

  expect(FakeWebSocket.instances).toHaveLength(4);
  manager.disconnect();
});

test("reports connection error and updates state on error event", async () => {
  let reportedError: Error | null = null;
  const states: string[] = [];
  const manager = new WebSocketManager({
    url: "ws://localhost:3003/message",
    onConnectionStateChange: (state) => states.push(state.status),
    onError: (err) => {
      reportedError = err;
    },
    reconnectAttempts: 0,
  });

  const connecting = manager.connect().catch((err) => err);
  expect(states).toEqual(["connecting"]);

  FakeWebSocket.instances[0]?.fail();
  const error = await connecting;

  expect(error).toBeInstanceOf(Error);
  expect(reportedError).toBeInstanceOf(Error);
  expect(states).toContain("error");
  manager.disconnect();
});

test("MultiWebSocketManager reuses active connection streams when already connected", async () => {
  const multi = new MultiWebSocketManager({
    onConnectionStateChange: () => {},
    onError: () => {},
  });

  const connecting1 = multi.connect("ws://localhost:3003/message");
  FakeWebSocket.instances[0]?.open();
  const streams1 = await connecting1;

  const streams2 = await multi.connect("ws://localhost:3003/message");
  expect(streams2.readable).toBe(streams1.readable);
  expect(streams2.writable).toBe(streams1.writable);
  expect(FakeWebSocket.instances).toHaveLength(1);

  multi.disconnect();
});

test("MultiWebSocketManager disconnects a single URL without affecting others", async () => {
  const multi = new MultiWebSocketManager({
    onConnectionStateChange: () => {},
    onError: () => {},
  });

  const conn1 = multi.connect("ws://localhost:3003/message");
  FakeWebSocket.instances[0]?.open();
  await conn1;

  const conn2 = multi.connect("ws://localhost:3006/message");
  FakeWebSocket.instances[1]?.open();
  await conn2;

  expect(multi.getActiveConnections()).toEqual([
    "ws://localhost:3003/message",
    "ws://localhost:3006/message",
  ]);

  multi.disconnect("ws://localhost:3003/message");
  expect(multi.getActiveConnections()).toEqual(["ws://localhost:3006/message"]);
  expect(multi.getConnectionState("ws://localhost:3003/message")).toBe("disconnected");
  expect(multi.getConnectionState("ws://localhost:3006/message")).toBe("connected");

  multi.disconnect();
  expect(multi.getActiveConnections()).toEqual([]);
});

test("an established socket that drops reports disconnected with an error and does not reconnect", async () => {
  const states: { status: string; error?: string }[] = [];
  const manager = new WebSocketManager({
    url: "ws://localhost:3003/message",
    onConnectionStateChange: (state) => states.push({ status: state.status, error: state.error }),
    onError: () => {},
    reconnectAttempts: 3,
    reconnectDelay: 100,
  });

  const connecting = manager.connect();
  FakeWebSocket.instances[0]?.open();
  await connecting;

  FakeWebSocket.instances[0]?.close();
  await vi.runAllTimersAsync();

  expect(states).toContainEqual({
    status: "disconnected",
    error: "Connection to the agent closed",
  });
  expect(FakeWebSocket.instances).toHaveLength(1);
  expect(manager.getConnectionState()).toBe("disconnected");
  expect(manager.getStreams()).toBeNull();
});

test("createWebSocketReadableStream uses addEventListener and does not replace existing handlers", () => {
  const ws = new FakeWebSocket("ws://localhost:3003/message");
  const onclose = () => {};
  const onerror = () => {};
  ws.onclose = onclose;
  ws.onerror = onerror;

  createWebSocketReadableStream(ws as unknown as WebSocket);

  expect(ws.onclose).toBe(onclose);
  expect(ws.onerror).toBe(onerror);
});

test("offers the configured subprotocols, and none when there are none", () => {
  const named = new MultiWebSocketManager({
    protocols: ["acp.client.tab-1"],
    onConnectionStateChange: () => {},
    onError: () => {},
  });
  void named.connect("ws://localhost:3003/message");
  expect(FakeWebSocket.instances[0]?.protocols).toEqual(["acp.client.tab-1"]);

  const plain = new MultiWebSocketManager({ onConnectionStateChange: () => {}, onError: () => {} });
  void plain.connect("ws://localhost:3004/message");
  expect(FakeWebSocket.instances[1]?.protocols).toBeUndefined();
});

test("a retry that opens the socket tells its owner, who can then take the streams", async () => {
  const reconnected = vi.fn();
  const manager = new WebSocketManager({
    url: "ws://localhost:3003/message",
    onConnectionStateChange: () => {},
    onError: () => {},
    onReconnect: reconnected,
    reconnectAttempts: 3,
    reconnectDelay: 100,
  });
  // The first attempt fails: connect() rejects, and that caller is gone for good
  const connecting = manager.connect().catch(() => "rejected");
  FakeWebSocket.instances[0]?.fail();
  expect(await connecting).toBe("rejected");
  expect(reconnected).not.toHaveBeenCalled();

  // The bridge comes up before the retry
  await vi.advanceTimersByTimeAsync(100);
  FakeWebSocket.instances[1]?.open();
  await vi.advanceTimersByTimeAsync(0);

  expect(reconnected).toHaveBeenCalledTimes(1);
  expect(manager.getConnectionState()).toBe("connected");
  expect(manager.getStreams()).not.toBeNull();
  manager.disconnect();
});

test("a first attempt that opens is not a reconnect, and neither is a retry that fails", async () => {
  const reconnected = vi.fn();
  const options = {
    url: "ws://localhost:3003/message",
    onConnectionStateChange: () => {},
    onError: () => {},
    onReconnect: reconnected,
    reconnectAttempts: 1,
    reconnectDelay: 100,
  };
  const straight = new WebSocketManager(options);
  const connecting = straight.connect();
  FakeWebSocket.instances[0]?.open();
  await connecting;
  straight.disconnect();

  const failing = new WebSocketManager(options);
  const attempt = failing.connect().catch(() => {});
  FakeWebSocket.instances[1]?.fail();
  await attempt;
  await vi.advanceTimersByTimeAsync(100);
  FakeWebSocket.instances[2]?.fail();
  await vi.runAllTimersAsync();

  expect(reconnected).not.toHaveBeenCalled();
  failing.disconnect();
});

test("MultiWebSocketManager says which url reconnected, and connect(url) then returns its streams", async () => {
  const reconnected: string[] = [];
  const manager = new MultiWebSocketManager({
    onConnectionStateChange: () => {},
    onError: () => {},
    onReconnect: (url) => reconnected.push(url),
    reconnectAttempts: 3,
    reconnectDelay: 100,
  });
  const url = "ws://localhost:3003/message";
  const connecting = manager.connect(url).catch(() => {});
  FakeWebSocket.instances[0]?.fail();
  await connecting;
  await vi.advanceTimersByTimeAsync(100);
  FakeWebSocket.instances[1]?.open();
  await vi.advanceTimersByTimeAsync(0);

  expect(reconnected).toEqual([url]);
  const streams = await manager.connect(url);
  expect(streams.readable).toBeDefined();
  // The open socket is reused: no third one
  expect(FakeWebSocket.instances).toHaveLength(2);
  manager.disconnect();
});
