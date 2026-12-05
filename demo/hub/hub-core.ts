/**
 * The persistent ACP hub's logic, with no I/O of its own: sockets and agent processes come in through
 * two tiny interfaces, so everything here runs under test with fakes. `cli.ts` wires it to real
 * WebSockets and child processes.
 *
 * Why it exists: `stdio-to-ws` starts one agent process per WebSocket and kills it when the socket
 * closes, so reloading the page killed whatever the agent was doing (a chat turn, a Software Factory
 * run). The hub keeps the process alive instead and lets a reloaded page pick up where it left off.
 *
 * Two modes, by whether the socket names a client:
 *
 *  - No client id (a bridge's own team members, say): ephemeral. A child per socket, killed when the
 *    socket closes, messages passed through untouched. Exactly what stdio-to-ws did.
 *  - A client id: persistent. One child per client, kept when the socket closes. A new socket with the
 *    same id re-attaches to it (and replaces an older one). Idle children are reaped after `idleTtlMs`.
 *
 * What a persistent client gets beyond a plain pipe:
 *
 *  - Request ids are rewritten, so a reloaded page, whose ids restart at 0, cannot collide with a
 *    request the previous page left in flight.
 *  - `initialize` reaches the agent once; later ones are answered from the first answer.
 *  - Every `session/update` is kept per session (consecutive text chunks merged, bounded in size). A
 *    `session/load` of a session the hub holds is answered from that, never sent to the agent, which
 *    would replay (and, for some agents, disturb) a session that is mid-turn.
 *  - A `session/prompt` that finishes while no page is attached keeps its outcome, which the page asks
 *    for with the `_use-acp/await_turn` extension method after it re-attaches.
 *  - Requests the agent makes of the client (permission prompts) wait for a page to answer them.
 *  - A page is sent a session's live updates only once it has asked about that session (a load, a
 *    prompt, anything naming it). Otherwise a session still running when the page reloads would
 *    stream into it before its load, and the load's replay would then repeat what it already got.
 *
 * Erasable TypeScript only (`#private`, no enums or parameter properties): the Node bridges run it with
 * type stripping.
 */

import type { GuardOrigin } from "./guardian/classify.ts";

type Id = string | number;

interface RpcMessage {
  jsonrpc?: string;
  id?: Id;
  method?: string;
  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC payloads are opaque to the hub
  params?: any;
  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC payloads are opaque to the hub
  result?: any;
  error?: unknown;
}

/** What the hub needs of a browser connection. */
export interface HubSocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

/** What the hub needs of an agent process. */
export interface ChildLink {
  send(text: string): void;
  kill(): void;
  readonly pid?: number;
}

export interface ChildHandlers {
  onMessage(text: string): void;
  onExit(): void;
}

/** What the hub hands back for a connected socket: feed it the socket's events. */
export interface HubConnection {
  message(text: string): void;
  close(): void;
}

export interface HubOptions {
  spawn(handlers: ChildHandlers): ChildLink;
  /** How long a persistent client's agent may sit with no page and no turn before it is stopped */
  idleTtlMs?: number;
  /** Replay bytes kept per session; past this the session is no longer replayable from the hub */
  maxReplayBytes?: number;
  now?: () => number;
  log?: (line: string) => void;
  /**
   * Called with every message that crosses an agent's boundary, in either direction: what
   * stdio-to-ws printed. At the agent rather than the socket, so an agent's work shows even
   * while no page is attached to it.
   */
  trace?: HubTrace;
  /**
   * Guards every connection for this origin, even one that doesn't say where it comes from: the
   * hubs of Software Factory (3009) and Agents Teams (3008), whose own agents start processes too.
   */
  guard?: GuardOrigin;
}

/** Where a connection says it comes from, for the process guardian (`?guard=<origin>&label=<l>`) */
export interface GuardTag {
  origin: GuardOrigin;
  /** The factory role or teams member; null when the connection didn't name one */
  label: string | null;
}

/** A guarded connection: what the guardian watches the process tree of, and how to stop its turn */
export interface GuardedConnection {
  /** The hub's name for it: `#n` for an ephemeral connection, the client id for a persistent one */
  connection: string;
  origin: GuardOrigin;
  label: string;
  pid: number | null;
  startedAt: number;
  /** The session of its last prompt, which a `session/cancel` would name */
  sessionId: string | null;
  turnActive: boolean;
}

/** What asking a guarded connection's agent to stop its turn came to */
export type InterruptResult =
  | { ok: true; sessionId: string }
  | { ok: false; reason: "unknown-connection" | "no-turn" };

/** Which way a message crossed the agent's boundary */
export type TraceDirection = "to-agent" | "from-agent";

/** `connection` names whose agent it is: a client id's first characters, or `#n` without one */
export type HubTrace = (direction: TraceDirection, connection: string, text: string) => void;

export const AWAIT_TURN_METHOD = "_use-acp/await_turn";
export const HUB_META_KEY = "use-acp/hub";

const DEFAULT_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_REPLAY_BYTES = 20 * 1024 * 1024;
const CHUNK_UPDATES = new Set(["agent_message_chunk", "agent_thought_chunk", "user_message_chunk"]);

interface TurnOutcome {
  stopReason?: string;
  // biome-ignore lint/suspicious/noExplicitAny: the agent's usage and _meta are passed along untouched
  usage?: any;
  // biome-ignore lint/suspicious/noExplicitAny: see above
  _meta?: any;
  error?: unknown;
}

interface Turn {
  startedAt: number;
  waiters: Array<(outcome: TurnOutcome) => void>;
}

interface FinishedTurn {
  startedAt: number;
  outcome: TurnOutcome;
}

interface Replayed {
  // biome-ignore lint/suspicious/noExplicitAny: a session/update's params, kept as the agent sent them
  params: any;
  size: number;
}

interface SessionState {
  replay: Replayed[];
  bytes: number;
  overflowed: boolean;
  /** The result of session/new or session/load: what a load answered from the hub returns */
  // biome-ignore lint/suspicious/noExplicitAny: an agent's response, opaque
  response: any;
  turn: Turn | null;
  finished: FinishedTurn | null;
}

interface PendingRequest {
  socket: HubSocket;
  origId: Id;
  method: string;
  sessionId?: string;
}

interface AgentRequest {
  text: string;
  sessionId?: string;
  sent: boolean;
}

interface Client {
  id: string;
  child: ChildLink;
  socket: HubSocket | null;
  initResult: unknown;
  initInFlight: boolean;
  initWaiters: Array<{ socket: HubSocket; id: Id }>;
  nextHubId: number;
  pending: Map<number, PendingRequest>;
  sessions: Map<string, SessionState>;
  /** Sessions the attached socket has asked about: the only known ones it is sent updates for */
  joined: Set<string>;
  agentRequests: Map<string, AgentRequest>;
  idleTimer: ReturnType<typeof setTimeout> | null;
  /** Set when the client's agent was started under guard, and kept for its whole life */
  guard: GuardTag | null;
  startedAt: number;
}

/** An ephemeral connection under guard, with the prompt it is running, if any */
interface EphemeralGuard {
  child: ChildLink;
  tag: GuardTag;
  startedAt: number;
  sessionId: string | null;
  promptId: Id | null;
}

function parse(text: string): RpcMessage | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const frame = (message: RpcMessage) => JSON.stringify({ jsonrpc: "2.0", ...message });

export class AcpHub {
  #options: HubOptions;
  #clients = new Map<string, Client>();
  #ephemeral = new Set<ChildLink>();
  #ephemeralGuards = new Map<string, EphemeralGuard>();
  #closed = false;
  /** Numbers the connections that come without a client id, for the log */
  #connections = 0;

  constructor(options: HubOptions) {
    this.#options = options;
  }

  /**
   * A socket connected. `clientId` makes it persistent; null makes it a plain pipe. `guard` is
   * where it says it comes from; the hub's own `guard` option covers a connection that doesn't.
   */
  connect(
    socket: HubSocket,
    clientId: string | null,
    guard: GuardTag | null = null,
  ): HubConnection {
    if (this.#closed) {
      socket.close(1013, "hub is shutting down");
      return { message() {}, close() {} };
    }
    const tag =
      guard ?? (this.#options.guard ? { origin: this.#options.guard, label: null } : null);
    return clientId === null
      ? this.#connectEphemeral(socket, tag)
      : this.#attach(socket, clientId, tag);
  }

  /** The connections under guard, ephemeral and persistent, with their agents' pids. */
  guarded(): GuardedConnection[] {
    const ephemeral = [...this.#ephemeralGuards.entries()].map(([connection, g]) => ({
      connection,
      origin: g.tag.origin,
      label: g.tag.label ?? connection,
      pid: g.child.pid ?? null,
      startedAt: g.startedAt,
      sessionId: g.sessionId,
      turnActive: g.promptId !== null,
    }));
    const persistent = [...this.#clients.values()].flatMap((client) => {
      if (!client.guard) return [];
      const sessions = [...client.sessions.entries()];
      const running = sessions.find(([, session]) => session.turn !== null);
      return [
        {
          connection: client.id,
          origin: client.guard.origin,
          label: client.guard.label ?? client.id.slice(0, 8),
          pid: client.child.pid ?? null,
          startedAt: client.startedAt,
          sessionId: running?.[0] ?? sessions.at(-1)?.[0] ?? null,
          turnActive: running !== undefined,
        },
      ];
    });
    return [...ephemeral, ...persistent];
  }

  /**
   * Ends a guarded connection's running turn, as a page's stop button would: a `session/cancel` to
   * its agent. The agent stays up, with its context; the turn's prompt answers "cancelled" to
   * whoever sent it. Only guarded connections: the guardian acts on nothing else.
   */
  interrupt(connection: string): InterruptResult {
    const guard = this.#ephemeralGuards.get(connection);
    if (guard) {
      if (guard.promptId === null || guard.sessionId === null)
        return { ok: false, reason: "no-turn" };
      return this.#cancel(guard.child, connection, guard.sessionId);
    }
    const client = this.#clients.get(connection);
    if (!client?.guard) return { ok: false, reason: "unknown-connection" };
    const running = [...client.sessions.entries()].find(([, session]) => session.turn !== null);
    if (!running) return { ok: false, reason: "no-turn" };
    return this.#cancel(client.child, connection, running[0]);
  }

  #cancel(child: ChildLink, connection: string, sessionId: string): InterruptResult {
    this.#log(`connection ${connection}: interrupting session ${sessionId}`);
    child.send(frame({ method: "session/cancel", params: { sessionId } }));
    return { ok: true, sessionId };
  }

  /** Stops every agent process and detaches every socket. */
  shutdown(): void {
    this.#closed = true;
    for (const client of this.#clients.values()) {
      if (client.idleTimer) clearTimeout(client.idleTimer);
      client.socket?.close(1001, "hub is shutting down");
      client.child.kill();
    }
    this.#clients.clear();
    for (const child of this.#ephemeral) child.kill();
    this.#ephemeral.clear();
  }

  status() {
    return {
      ephemeralConnections: this.#ephemeral.size,
      guarded: this.guarded(),
      clients: [...this.#clients.values()].map((client) => ({
        clientId: client.id,
        pid: client.child.pid ?? null,
        attached: client.socket !== null,
        pendingAgentRequests: client.agentRequests.size,
        sessions: [...client.sessions.entries()].map(([id, session]) => ({
          sessionId: id,
          replayable: !session.overflowed && session.response !== null,
          bufferedUpdates: session.replay.length,
          bytes: session.bytes,
          turn: session.turn
            ? { startedAt: session.turn.startedAt }
            : session.finished
              ? { startedAt: session.finished.startedAt, finished: true }
              : null,
        })),
      })),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Ephemeral: a pipe, as stdio-to-ws was
  // -------------------------------------------------------------------------------------------

  #connectEphemeral(socket: HubSocket, tag: GuardTag | null): HubConnection {
    let alive = true;
    this.#connections += 1;
    const label = `#${this.#connections}`;
    let guard: EphemeralGuard | null = null;
    const child: ChildLink = this.#spawn(label, {
      onMessage: (text) => {
        if (guard?.promptId != null) this.#ephemeralFromAgent(guard, text);
        if (alive) socket.send(text);
      },
      onExit: () => {
        this.#ephemeral.delete(child);
        this.#ephemeralGuards.delete(label);
        if (alive) {
          alive = false;
          this.#log(`connection ${label}: agent exited`);
          socket.close(1011, "agent process exited");
        }
      },
    });
    this.#ephemeral.add(child);
    if (tag) {
      guard = { child, tag, startedAt: this.#now(), sessionId: null, promptId: null };
      this.#ephemeralGuards.set(label, guard);
    }
    const guardNote = tag ? `, guarded: ${tag.origin}${tag.label ? ` ${tag.label}` : ""}` : "";
    this.#log(`connection ${label} opened (pid ${child.pid ?? "?"}${guardNote})`);
    return {
      message: (text) => {
        if (guard) this.#ephemeralToAgent(guard, text);
        child.send(text);
      },
      close: () => {
        if (!alive) return;
        alive = false;
        this.#ephemeral.delete(child);
        this.#ephemeralGuards.delete(label);
        this.#log(`connection ${label} closed`);
        child.kill();
      },
    };
  }

  /** A guarded pipe's prompt starts: remember its session, so it can be cancelled */
  #ephemeralToAgent(guard: EphemeralGuard, text: string): void {
    const message = parse(text);
    if (message?.method !== "session/prompt" || message.id === undefined) return;
    guard.promptId = message.id;
    guard.sessionId =
      typeof message.params?.sessionId === "string" ? message.params.sessionId : null;
  }

  /** ...and ends with the agent's answer to it */
  #ephemeralFromAgent(guard: EphemeralGuard, text: string): void {
    const message = parse(text);
    if (message && message.method === undefined && message.id === guard.promptId) {
      guard.promptId = null;
    }
  }

  /**
   * Starts an agent whose every line, in and out, is reported to `trace` under `label`.
   * Without a trace it is the agent as spawned.
   */
  #spawn(label: string, handlers: ChildHandlers): ChildLink {
    const trace = this.#options.trace;
    if (!trace) return this.#options.spawn(handlers);
    const child = this.#options.spawn({
      onMessage: (text) => {
        trace("from-agent", label, text);
        handlers.onMessage(text);
      },
      onExit: handlers.onExit,
    });
    return {
      get pid() {
        return child.pid;
      },
      send: (text) => {
        trace("to-agent", label, text);
        child.send(text);
      },
      kill: () => child.kill(),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Persistent
  // -------------------------------------------------------------------------------------------

  #attach(socket: HubSocket, clientId: string, tag: GuardTag | null): HubConnection {
    const client = this.#clients.get(clientId) ?? this.#start(clientId, tag);
    if (client.idleTimer) {
      clearTimeout(client.idleTimer);
      client.idleTimer = null;
    }
    const previous = client.socket;
    if (previous && previous !== socket) {
      // Answers owed to the old socket have nowhere to go; the requests it never answered go to this one
      for (const request of client.agentRequests.values()) request.sent = false;
      previous.close(4001, "replaced by a newer connection of this client");
    }
    client.socket = socket;
    client.joined = new Set();
    this.#log(`client ${clientId} attached (pid ${client.child.pid ?? "?"})`);
    this.#flushUnscoped(client);

    return {
      message: (text) => this.#fromSocket(client, socket, text),
      close: () => this.#detach(client, socket),
    };
  }

  #start(clientId: string, tag: GuardTag | null): Client {
    const client: Client = {
      id: clientId,
      child: undefined as unknown as ChildLink,
      socket: null,
      initResult: null,
      initInFlight: false,
      initWaiters: [],
      nextHubId: 1,
      pending: new Map(),
      sessions: new Map(),
      joined: new Set(),
      agentRequests: new Map(),
      idleTimer: null,
      guard: tag,
      startedAt: this.#now(),
    };
    client.child = this.#spawn(clientId.slice(0, 8), {
      onMessage: (text) => this.#fromChild(client, text),
      onExit: () => this.#childExited(client),
    });
    this.#clients.set(clientId, client);
    return client;
  }

  #detach(client: Client, socket: HubSocket): void {
    if (client.socket !== socket) return;
    client.socket = null;
    for (const request of client.agentRequests.values()) request.sent = false;
    this.#log(`client ${client.id} detached; its agent keeps running`);
    this.#scheduleIdle(client);
  }

  #scheduleIdle(client: Client): void {
    if (client.idleTimer) clearTimeout(client.idleTimer);
    const ttl = this.#options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
    client.idleTimer = setTimeout(() => {
      client.idleTimer = null;
      if (client.socket !== null || this.#clients.get(client.id) !== client) return;
      // A turn still running is work in progress, not idleness
      const working = [...client.sessions.values()].some((session) => session.turn !== null);
      if (working) {
        this.#scheduleIdle(client);
        return;
      }
      this.#log(`client ${client.id} idle for ${ttl}ms; stopping its agent`);
      this.#clients.delete(client.id);
      client.child.kill();
    }, ttl);
    client.idleTimer.unref?.();
  }

  #childExited(client: Client): void {
    if (this.#clients.get(client.id) === client) this.#clients.delete(client.id);
    if (client.idleTimer) clearTimeout(client.idleTimer);
    client.idleTimer = null;
    const socket = client.socket;
    client.socket = null;
    this.#log(`client ${client.id}: agent exited`);
    socket?.close(1011, "agent process exited");
  }

  // -------------------------------------------------------------------------------------------
  // Page -> agent
  // -------------------------------------------------------------------------------------------

  #fromSocket(client: Client, socket: HubSocket, text: string): void {
    if (client.socket !== socket) return;
    const message = parse(text);
    if (!message) {
      this.#log(`client ${client.id}: dropped a message that is not JSON`);
      return;
    }

    // A reply to a request the agent made of the client: the agent's own id, passed straight on
    if (message.method === undefined && message.id !== undefined) {
      client.agentRequests.delete(String(message.id));
      client.child.send(text);
      return;
    }
    // A notification (session/cancel and the like)
    if (message.method !== undefined && message.id === undefined) {
      client.child.send(text);
      return;
    }
    if (message.method === undefined || message.id === undefined) return;
    this.#request(client, socket, message as RpcMessage & { id: Id; method: string });
  }

  #request(client: Client, socket: HubSocket, message: RpcMessage & { id: Id; method: string }) {
    const sessionId: string | undefined = message.params?.sessionId;
    // Asking about a session is joining it, from the next message on
    if (sessionId) client.joined.add(sessionId);

    if (message.method === AWAIT_TURN_METHOD) {
      this.#awaitTurn(client, socket, message.id, sessionId);
      return;
    }

    if (message.method === "initialize") {
      if (client.initResult !== null) {
        // Nothing reaches the agent, so nothing is traced: say why
        this.#log(`client ${client.id}: answered initialize from the agent's first answer`);
        socket.send(frame({ id: message.id, result: client.initResult }));
        return;
      }
      client.initWaiters.push({ socket, id: message.id });
      if (client.initInFlight) return;
      client.initInFlight = true;
      this.#forward(client, socket, message);
      return;
    }

    if (message.method === "session/load" && sessionId) {
      const session = client.sessions.get(sessionId);
      if (session && !session.overflowed && session.response !== null) {
        this.#log(
          `client ${client.id}: answered session/load of ${sessionId} from the hub's copy (${session.replay.length} updates)`,
        );
        this.#replay(client, socket, message.id, sessionId, session);
        return;
      }
      // The agent will replay the whole session: start the hub's copy over from that
      const fresh = this.#session(client, sessionId);
      fresh.replay = [];
      fresh.bytes = 0;
      fresh.overflowed = false;
      fresh.response = null;
    }

    if (message.method === "session/prompt" && sessionId) {
      const session = this.#session(client, sessionId);
      if (session.turn === null) {
        session.turn = { startedAt: this.#now(), waiters: [] };
        session.finished = null;
      }
      // Agents do not echo what the user typed, but a replay has to show it
      for (const block of message.params?.prompt ?? []) {
        this.#record(session, {
          sessionId,
          update: { sessionUpdate: "user_message_chunk", content: block },
        });
      }
    }

    this.#forward(client, socket, message);
  }

  #forward(client: Client, socket: HubSocket, message: RpcMessage & { id: Id; method: string }) {
    const hubId = client.nextHubId++;
    client.pending.set(hubId, {
      socket,
      origId: message.id,
      method: message.method,
      sessionId: message.params?.sessionId,
    });
    client.child.send(frame({ ...message, id: hubId }));
  }

  // -------------------------------------------------------------------------------------------
  // Agent -> page
  // -------------------------------------------------------------------------------------------

  #fromChild(client: Client, text: string): void {
    const message = parse(text);
    if (!message) {
      client.socket?.send(text);
      return;
    }

    // The agent asking the client something: hold it until a page can answer
    if (message.method !== undefined && message.id !== undefined) {
      const request: AgentRequest = { text, sessionId: message.params?.sessionId, sent: false };
      client.agentRequests.set(String(message.id), request);
      if (client.socket) {
        client.socket.send(text);
        request.sent = true;
      }
      return;
    }

    // A notification
    if (message.method !== undefined) {
      const sessionId: string | undefined =
        message.method === "session/update" ? message.params?.sessionId : undefined;
      if (!sessionId) {
        client.socket?.send(text);
        return;
      }
      const known = client.sessions.has(sessionId);
      this.#record(this.#session(client, sessionId), message.params);
      // A session the hub had never seen is new to this page too; a known one waits for its load
      if (client.socket && (client.joined.has(sessionId) || !known)) {
        client.joined.add(sessionId);
        client.socket.send(text);
      }
      return;
    }

    // A response to something a page asked
    if (typeof message.id === "number") this.#response(client, message.id, message);
  }

  #response(client: Client, hubId: number, message: RpcMessage): void {
    const request = client.pending.get(hubId);
    if (!request) return;
    client.pending.delete(hubId);
    const failed = message.error !== undefined;
    const sessionId = request.sessionId;

    if (request.method === "initialize") {
      client.initInFlight = false;
      if (!failed) client.initResult = message.result;
      const waiters = client.initWaiters;
      client.initWaiters = [];
      for (const waiter of waiters) {
        if (client.socket !== waiter.socket) continue;
        waiter.socket.send(
          frame(
            failed
              ? { id: waiter.id, error: message.error }
              : { id: waiter.id, result: message.result },
          ),
        );
      }
      return;
    }

    if (!failed) this.#learn(client, request, message.result);

    if (request.method === "session/prompt" && sessionId) {
      this.#endTurn(client, request, message);
      return;
    }
    this.#answer(client, request, message);
  }

  /** Keeps what a successful response says about a session, for answering its loads later. */
  // biome-ignore lint/suspicious/noExplicitAny: an agent's response, opaque
  #learn(client: Client, request: PendingRequest, result: any): void {
    const { method, sessionId } = request;
    if (method === "session/new" && typeof result?.sessionId === "string") {
      this.#session(client, result.sessionId).response = result;
      if (client.socket === request.socket) client.joined.add(result.sessionId);
    } else if (method === "session/load" && sessionId) {
      this.#session(client, sessionId).response = result ?? {};
    } else if ((method === "session/close" || method === "session/delete") && sessionId) {
      client.sessions.delete(sessionId);
    } else if (method === "session/set_config_option" && sessionId && result?.configOptions) {
      const session = client.sessions.get(sessionId);
      if (session?.response)
        session.response = { ...session.response, configOptions: result.configOptions };
    }
  }

  #answer(client: Client, request: PendingRequest, message: RpcMessage): void {
    // The page that asked may be gone; this client's current page did not ask, so it gets nothing
    if (client.socket !== request.socket) return;
    request.socket.send(
      frame(
        message.error !== undefined
          ? { id: request.origId, error: message.error }
          : { id: request.origId, result: message.result },
      ),
    );
  }

  #endTurn(client: Client, request: PendingRequest, message: RpcMessage): void {
    const session = client.sessions.get(request.sessionId as string);
    const turn = session?.turn ?? null;
    if (session) session.turn = null;

    const outcome: TurnOutcome =
      message.error !== undefined
        ? { error: message.error }
        : {
            stopReason: message.result?.stopReason,
            usage: message.result?.usage,
            _meta: message.result?._meta,
          };

    // The page that prompted is still here: it gets the answer it asked for, as on any connection
    const askerPresent = client.socket === request.socket;
    if (askerPresent) {
      this.#answer(client, request, message);
      for (const waiter of turn?.waiters ?? []) waiter(outcome);
      return;
    }
    // Otherwise a page that re-attached may be waiting for it, or will ask for it later
    const waiters = turn?.waiters ?? [];
    if (waiters.length > 0) {
      for (const waiter of waiters) waiter(outcome);
    } else if (session && turn) {
      session.finished = { startedAt: turn.startedAt, outcome };
    }
  }

  // -------------------------------------------------------------------------------------------
  // Sessions: the replay buffer, loads answered from it, and turns that outlive a page
  // -------------------------------------------------------------------------------------------

  #session(client: Client, sessionId: string): SessionState {
    let session = client.sessions.get(sessionId);
    if (!session) {
      session = {
        replay: [],
        bytes: 0,
        overflowed: false,
        response: null,
        turn: null,
        finished: null,
      };
      client.sessions.set(sessionId, session);
    }
    return session;
  }

  // biome-ignore lint/suspicious/noExplicitAny: a session/update's params
  #record(session: SessionState, params: any): void {
    if (session.overflowed) return;
    const update = params?.update;
    const last = session.replay[session.replay.length - 1];
    const text = update?.content?.type === "text" ? update.content.text : undefined;

    // Consecutive text chunks of one kind are one message to a reader; keeping them whole keeps the
    // buffer small. Only when nothing but the text differs, so ids and metadata are never mixed up.
    if (last && CHUNK_UPDATES.has(update?.sessionUpdate) && typeof text === "string") {
      const before = last.params?.update;
      if (
        before?.sessionUpdate === update.sessionUpdate &&
        before.content?.type === "text" &&
        typeof before.content.text === "string" &&
        JSON.stringify({ ...before, content: undefined }) ===
          JSON.stringify({ ...update, content: undefined }) &&
        JSON.stringify(last.params?._meta) === JSON.stringify(params?._meta)
      ) {
        before.content.text += text;
        last.size += text.length;
        session.bytes += text.length;
        this.#capReplay(session);
        return;
      }
    }

    const size = JSON.stringify(params).length;
    session.replay.push({ params, size });
    session.bytes += size;
    this.#capReplay(session);
  }

  #capReplay(session: SessionState): void {
    if (session.bytes <= (this.#options.maxReplayBytes ?? DEFAULT_MAX_REPLAY_BYTES)) return;
    // Too much to hold: this session's loads go to the agent again, which replays from its own history
    session.overflowed = true;
    session.replay = [];
    session.bytes = 0;
  }

  #replay(
    client: Client,
    socket: HubSocket,
    id: Id,
    sessionId: string,
    session: SessionState,
  ): void {
    for (const entry of session.replay) {
      socket.send(frame({ method: "session/update", params: entry.params }));
    }
    const turn = session.turn
      ? { startedAt: session.turn.startedAt, inFlight: true }
      : session.finished
        ? { startedAt: session.finished.startedAt, inFlight: false }
        : null;
    const response = session.response ?? {};
    socket.send(
      frame({
        id,
        result: { ...response, _meta: { ...response._meta, [HUB_META_KEY]: { turn } } },
      }),
    );
    // Whatever the agent was waiting on this session for, a page can answer now
    for (const request of client.agentRequests.values()) {
      if (request.sessionId === sessionId && !request.sent) {
        socket.send(request.text);
        request.sent = true;
      }
    }
  }

  /** Requests no session load will deliver: sent as soon as a page attaches. */
  #flushUnscoped(client: Client): void {
    if (!client.socket) return;
    for (const request of client.agentRequests.values()) {
      if (request.sessionId === undefined && !request.sent) {
        client.socket.send(request.text);
        request.sent = true;
      }
    }
  }

  #awaitTurn(client: Client, socket: HubSocket, id: Id, sessionId: string | undefined): void {
    const session = sessionId ? client.sessions.get(sessionId) : undefined;
    const reply = (outcome: TurnOutcome) => {
      if (client.socket !== socket) {
        // The page left again before the turn ended: keep the outcome for the next one
        if (session && outcome.error === undefined) {
          session.finished = { startedAt: this.#now(), outcome };
        }
        return;
      }
      socket.send(frame({ id, result: { ...outcome, turn: true } }));
    };

    if (session?.finished) {
      const { outcome } = session.finished;
      session.finished = null;
      reply(outcome);
    } else if (session?.turn) {
      session.turn.waiters.push(reply);
    } else {
      socket.send(frame({ id, result: { turn: false } }));
    }
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #log(line: string): void {
    this.#options.log?.(line);
  }
}
