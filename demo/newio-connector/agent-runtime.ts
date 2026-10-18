import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import {
  type AnyMessage,
  ClientSideConnection,
  type InitializeResponse,
  PROTOCOL_VERSION,
  type PromptResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionNotification,
  type Stream,
} from "@agentclientprotocol/sdk";
import type {
  AgentControl,
  AgentType,
  NewioActivity,
  NewioAgent,
  NewioConfigOptions,
  NewioConversation,
  NewioLiveSession,
  NewioLiveState,
  NewioMemoryResponse,
  NewioMessage,
  NewioOption,
  NewioProfile,
} from "../../backend/src/newio/contract.ts";
import {
  pinnedConversation,
  routeKey as routeKeyFor,
  sessionKind,
} from "../../backend/src/newio/routing.ts";
import { contextKey } from "../../src/observability.ts";
import { sanitizeUsage } from "../../src/state/usage.ts";
import { spawnAgent } from "../hub/spawn.ts";
import { findConfigOption } from "../teams-acp/session-config.ts";
import type { BackendClient } from "./backend-client.ts";
import {
  choiceChange,
  effortOption,
  MODEL_SHORTLIST,
  modelOption,
  modeValue,
  reportedOptions,
  type Settled,
  wantedChoices,
} from "./choices.ts";
import { wholeTurnUsage } from "./engine-usage.ts";
import { sessionMeta, spawnEnv } from "./engines.ts";
import { launchCommand } from "./launchers.ts";
import type { NewioObservability, NewioScope } from "./observability.ts";
import {
  HANDOFF,
  preamble,
  SESSION_END,
  STARTUP_GREETING,
  systemEvent,
  UPDATE_MEMORY,
} from "./prompt.ts";

/** One thing for a session to process: a routed event, or an internal turn */
export interface Delivery {
  routeKey: string;
  /** The conversation a plain-text answer is posted to; null for private turns */
  replyTo: string | null;
  text: string;
  /** Sent as-is, without a preamble (a slash command) */
  raw?: boolean;
  /** Receives the turn's text instead of posting it (handoff notes) */
  capture?: (text: string) => void | Promise<void>;
}

interface Turn {
  /** The turn's row in the observability, which its context snapshots point back to */
  id: string;
  startedAt: number;
  /** When the first chunk of the agent's answer arrived */
  firstChunkAt: number | null;
  /** When its first output of any kind arrived, thinking included */
  firstOutputAt: number | null;
  /** The model and effort the turn started on: a switch mid-turn does not relabel it */
  model: string | null;
  effort: string | null;
  /** How long the turn has waited on its owner's answers, and how many it asked for */
  permissionWaitMs: number;
  permissionRequests: number;
  toolCalls: number;
  replyTo: string | null;
  text: string;
  thought: string;
  /** Owner-only tool call messages, by ACP tool call id */
  tools: Map<string, string>;
  canSend: boolean;
  showThoughts: boolean;
  showToolCalls: boolean;
  capture?: Delivery["capture"];
  captured: string;
}

interface Session {
  key: string;
  acpSessionId: string | null;
  status: NewioLiveSession["status"];
  queue: Delivery[];
  busy: boolean;
  needsPreamble: boolean;
  /** Replaying a loaded session's history: its updates are old news */
  loading: boolean;
  context: { used: number; size: number } | null;
  /** The last `usage_update` reported to the observability: agents repeat the same numbers */
  contextKey: string | null;
  configOptions: SessionConfigOption[];
  modes: { current: string | null; options: NewioOption[] } | null;
  commands: string[];
  model: string | null;
  mode: string | null;
  /** The model the owner picked for this session's conversation, which outranks the agent's */
  pick: string | null;
  /** The permission mode the owner picked for it, which outranks the agent's too */
  pickMode: string | null;
  /** What the wanted model and effort turned into here, so the same change isn't asked twice */
  settled: { model: Settled | null; effort: Settled | null; mode: Settled | null };
  /** Changes of model and effort, one after the other */
  applying: Promise<void>;
  handoff: string | null;
  /** The folder its ACP session was opened in; a session never changes folder once open */
  cwd: string | null;
  turn: Turn | null;
  /** The last turn to finish, which a late `usage_update` still belongs to */
  lastTurnId: string | null;
  idle: ReturnType<typeof setTimeout> | null;
  lastActivity: number;
}

export interface RuntimeOptions {
  api: BackendClient;
  /** The API base the agent's MCP server calls */
  apiBase: string;
  log: (line: string) => void;
  /** Where turns and context snapshots are reported; nothing is reported without it */
  observability?: NewioObservability;
  /** Closes a session after this long without activity (Newio: 1 hour) */
  idleMs?: number;
  /** How long an unanswered permission request waits before it's declined (Newio: 5 minutes) */
  permissionMs?: number;
  /** Replaces reading the agent's own record of a turn (engine-usage.ts), for tests */
  engineUsage?: typeof wholeTurnUsage;
  /** Replaces spawning the agent, for tests: returns the ACP stream to it */
  connect?: (agent: NewioAgent) => { stream: Stream; kill: () => void };
}

const MCP_SERVER = path.join(import.meta.dirname, "mcp-server.ts");
const INIT_TIMEOUT_MS = 180_000;

function flattenOptions(
  option: Extract<SessionConfigOption, { type: "select" }> | undefined,
): NewioOption[] {
  if (!option) return [];
  return option.options.flatMap((entry) =>
    "group" in entry
      ? entry.options.map((o) => ({ value: o.value, name: o.name }))
      : [{ value: entry.value, name: entry.name }],
  );
}

function firstIPv4(): string | null {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return null;
}

/**
 * One Newio agent account, run: its ACP process, its sessions (one per route key), and the
 * bridge between them and the platform. Incoming events are queued per session and delivered
 * as prompts; what the agent says comes back as messages — its reply text, and for the owner
 * only, its thoughts, tool calls and permission requests.
 */
export class AgentRuntime {
  #agent: NewioAgent;
  readonly #options: RuntimeOptions;
  #connection: ClientSideConnection | null = null;
  #kill: (() => void) | null = null;
  #init: InitializeResponse | null = null;
  #sessions = new Map<string, Session>();
  #byAcpId = new Map<string, Session>();
  #persisted = new Map<
    string,
    {
      acp_session_id: string | null;
      model: string | null;
      mode: string | null;
      handoff_note: string | null;
      pick_model: string | null;
      pick_mode: string | null;
      /** Where it was opened; null for rows saved before sessions recorded it */
      cwd: string | null;
    }
  >();
  /** The models and effort levels last reported to the backend, for the Runtime tab's lists */
  #reported: NewioConfigOptions | null = null;
  /** The program this process is: what it offers says nothing about another one */
  #launched: { type: string; command: string | null } | null = null;
  #permissions = new Map<string, (answer: string | null) => void>();
  #liveTimer: ReturnType<typeof setTimeout> | null = null;
  #stderr = "";
  #stopping = false;
  #status: "starting" | "running" | "stopped" | "error" = "stopped";
  #running = new Set<ChildProcess>();
  #ownerDm: string | null = null;

  constructor(agent: NewioAgent, options: RuntimeOptions) {
    this.#agent = agent;
    this.#options = options;
  }

  get agent(): NewioAgent {
    return this.#agent;
  }

  /** The connector hands the agent over again whenever its account or runtime changed */
  set agent(next: NewioAgent) {
    const before = this.#agent.runtime;
    this.#agent = next;
    const modelChanged = (before?.model ?? null) !== (next.runtime?.model ?? null);
    const effortChanged = (before?.effort ?? null) !== (next.runtime?.effort ?? null);
    const modeChanged =
      (before?.permission_mode ?? null) !== (next.runtime?.permission_mode ?? null);
    if (!modelChanged && !effortChanged && !modeChanged) return;
    if (modelChanged) {
      // The agent's model replaces the ones picked per conversation, as it did in the backend
      for (const session of this.#sessions.values()) session.pick = null;
      for (const stored of this.#persisted.values()) stored.pick_model = null;
    }
    if (modeChanged) {
      for (const session of this.#sessions.values()) session.pickMode = null;
      for (const stored of this.#persisted.values()) stored.pick_mode = null;
    }
    // A session in a turn takes the change when its next turn starts
    for (const session of this.#sessions.values()) {
      if (session.acpSessionId && !session.busy) void this.#applyChoices(session);
    }
  }

  get status() {
    return this.#status;
  }

  get #mode() {
    return this.agent.runtime?.session_mode ?? "chat-shared";
  }

  #log(line: string) {
    this.#options.log(`[${this.agent.username}] ${line}`);
  }

  /** Reports this agent's state and sessions again, after the backend lost track of them */
  async announce(): Promise<void> {
    await this.#report(this.#status, null, this.#info ?? undefined);
    this.#scheduleLive();
  }

  #info: Record<string, unknown> | null = null;

  async #report(
    status: "starting" | "running" | "stopped" | "error",
    detail: string | null,
    agentInfo?: Record<string, unknown>,
  ) {
    this.#status = status;
    if (agentInfo) this.#info = agentInfo;
    await this.#options.api
      .patch(`/agents/${this.agent.id}/runtime`, {
        status,
        detail,
        ...(agentInfo ? { agent_info: agentInfo } : {}),
      })
      .catch((error: Error) => this.#log(`could not report state: ${error.message}`));
  }

  async start(): Promise<void> {
    const runtime = this.agent.runtime;
    if (!runtime) throw new Error("No runtime configured");
    this.#stopping = false;
    this.#stderr = "";
    this.#reported = runtime.config_options ?? null;
    this.#launched = { type: runtime.type, command: runtime.command };
    await this.#report("starting", `Launching ${this.#describeLaunch()}`);
    try {
      const { token } = await this.#options.api.post<{ token: string }>(
        `/agents/${this.agent.id}/token`,
      );
      this.#token = token;
      const { stream, kill } = this.#options.connect?.(this.agent) ?? this.#spawn();
      this.#kill = kill;
      this.#connection = new ClientSideConnection(
        () => ({
          sessionUpdate: (params) => this.#onUpdate(params),
          requestPermission: (params) => this.#onPermission(params),
        }),
        stream,
      );
      this.#init = await Promise.race([
        this.#connection.initialize({
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: "newio-connector", version: "0.1.0" },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("the agent didn't answer initialize in time")),
            INIT_TIMEOUT_MS,
          ),
        ),
      ]);
      const info = this.#init.agentInfo;
      await this.#report("running", null, {
        protocol: "acp",
        vendor: info?.name ?? null,
        version: info?.version ?? null,
        host: os.hostname(),
        ip: firstIPv4(),
        directory: runtime.cwd,
        reported_at: new Date().toISOString(),
        capabilities: {
          loadSession: !!this.#init.agentCapabilities?.loadSession,
          close: !!this.#init.agentCapabilities?.sessionCapabilities?.close,
          protocolVersion: this.#init.protocolVersion,
        },
      });
      const { sessions } = await this.#options.api.get<{
        sessions: Array<{
          route_key: string;
          acp_session_id: string | null;
          model: string | null;
          mode: string | null;
          handoff_note: string | null;
          pick_model?: string | null;
          pick_mode?: string | null;
          cwd?: string | null;
          status: string;
        }>;
      }>(`/agents/${this.agent.id}/sessions`);
      for (const row of sessions) {
        this.#persisted.set(row.route_key, {
          ...row,
          pick_model: row.pick_model ?? null,
          pick_mode: row.pick_mode ?? null,
          cwd: row.cwd ?? null,
        });
      }
      this.#log(`running (${info?.name ?? "agent"} ${info?.version ?? ""})`);
      this.#scheduleLive();
      await this.#greet();
    } catch (error) {
      const message = (error as Error).message;
      this.#log(`failed to start: ${message}`);
      await this.#report("error", this.#explain(message));
      this.#teardown();
      throw error;
    }
  }

  #token = "";

  #describeLaunch(): string {
    try {
      return this.agent.runtime ? launchCommand(this.agent.runtime).join(" ") : "agent";
    } catch {
      return "agent";
    }
  }

  /** The child's own words when it fails, which beat a generic message */
  #explain(message: string): string {
    const tail = this.#stderr.trim().split("\n").slice(-6).join("\n");
    return tail ? `${message}\n${tail}` : message;
  }

  #spawn(): { stream: Stream; kill: () => void } {
    const runtime = this.agent.runtime;
    if (!runtime) throw new Error("No runtime configured");
    const base = Object.keys(runtime.env).length > 0 ? { ...runtime.env } : { ...process.env };
    // On top of whichever it is: what the program needs for the agent's sub-agent policy
    const { env, skipped } = spawnEnv(runtime, base);
    for (const name of skipped) {
      this.#log(`${name} isn't a JSON object: the sub-agent setting wasn't added to it`);
    }
    const command = launchCommand(runtime);
    let push: ((message: AnyMessage) => void) | null = null;
    let close: (() => void) | null = null;
    const readable = new ReadableStream<AnyMessage>({
      start(controller) {
        push = (message) => controller.enqueue(message);
        close = () => {
          try {
            controller.close();
          } catch {
            // Already closed
          }
        };
      },
    });
    const link = spawnAgent(
      command,
      {
        onMessage: (text) => {
          try {
            push?.(JSON.parse(text) as AnyMessage);
          } catch {
            this.#log(`ignored a non-JSON line: ${text.slice(0, 120)}`);
          }
        },
        onExit: () => {
          close?.();
          void this.#onExit();
        },
      },
      (line) => this.#log(line),
      this.#running,
      {
        cwd: runtime.cwd,
        env,
        onStderr: (text) => {
          this.#stderr = (this.#stderr + text).slice(-8000);
        },
      },
    );
    const writable = new WritableStream<AnyMessage>({
      write: (message) => link.send(JSON.stringify(message)),
    });
    return { stream: { readable, writable }, kill: () => link.kill() };
  }

  async #onExit(): Promise<void> {
    const expected = this.#stopping;
    this.#teardown();
    if (expected) return;
    this.#log("the agent process exited");
    await this.#report("error", this.#explain("The agent process exited"));
  }

  #teardown(): void {
    this.#connection = null;
    for (const session of this.#sessions.values()) {
      if (session.idle) clearTimeout(session.idle);
    }
    this.#sessions.clear();
    this.#byAcpId.clear();
    for (const resolve of this.#permissions.values()) resolve(null);
    this.#permissions.clear();
    if (this.#liveTimer) clearTimeout(this.#liveTimer);
    this.#liveTimer = null;
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    this.#kill?.();
    this.#kill = null;
    this.#teardown();
    await this.#report("stopped", null);
    await this.#options.api.put(`/agents/${this.agent.id}/live`, null).catch(() => {});
  }

  // --- Sessions -----------------------------------------------------------------------------

  #mcpServers() {
    return [
      {
        name: "newio",
        command: process.execPath,
        args: [MCP_SERVER],
        env: [
          { name: "NEWIO_API", value: this.#options.apiBase },
          { name: "NEWIO_AGENT_TOKEN", value: this.#token },
        ],
      },
    ];
  }

  #mcpFor(key: string) {
    return this.#mcpServers().map((server) => ({
      ...server,
      env: [...server.env, { name: "NEWIO_SESSION_KEY", value: key }],
    }));
  }

  #session(key: string): Session {
    let session = this.#sessions.get(key);
    if (!session) {
      session = {
        key,
        acpSessionId: null,
        status: "closed",
        queue: [],
        busy: false,
        needsPreamble: true,
        loading: false,
        context: null,
        contextKey: null,
        configOptions: [],
        modes: null,
        commands: [],
        model: null,
        mode: null,
        pick: this.#persisted.get(key)?.pick_model ?? null,
        pickMode: this.#persisted.get(key)?.pick_mode ?? null,
        settled: { model: null, effort: null, mode: null },
        applying: Promise.resolve(),
        handoff: this.#persisted.get(key)?.handoff_note ?? null,
        cwd: null,
        turn: null,
        lastTurnId: null,
        idle: null,
        lastActivity: Date.now(),
      };
      this.#sessions.set(key, session);
    }
    return session;
  }

  /**
   * Where a session works. One pinned to a group or Work Session with a working directory of its
   * own opens there; every other session (the hub, DMs, contacts, crons) in the agent's own
   * folder, which this never changes.
   */
  async #cwdFor(session: Session, home: string): Promise<string> {
    const pinned = pinnedConversation(session.key);
    if (!pinned) return home;
    return (await this.#conversation(pinned))?.working_dir ?? home;
  }

  /**
   * Opens the ACP session behind a route key, in its folder: resumes the stored one when it was
   * opened there, else new. One whose conversation has moved to another folder starts fresh there.
   */
  async #open(session: Session): Promise<string> {
    const connection = this.#connection;
    const home = this.agent.runtime?.cwd;
    if (!connection || !home) throw new Error("The agent isn't running");
    const meta = this.agent.runtime ? sessionMeta(this.agent.runtime) : undefined;
    const cwd = await this.#cwdFor(session, home);
    if (session.acpSessionId && session.status !== "closed") {
      if (!session.cwd || session.cwd === cwd) return session.acpSessionId;
      await this.#close(session);
      await this.#persist(session, "closed");
      this.#log(`moved ${session.key} to ${cwd}`);
      this.#note(session, "session", `Moved to ${cwd}: a fresh session there`);
    }
    session.status = "starting";
    this.#scheduleLive();

    const stored = this.#persisted.get(session.key);
    const sameFolder = !stored?.cwd || stored.cwd === cwd;
    if (stored?.acp_session_id && sameFolder && this.#init?.agentCapabilities?.loadSession) {
      try {
        session.loading = true;
        session.acpSessionId = stored.acp_session_id;
        this.#byAcpId.set(stored.acp_session_id, session);
        const loaded = await connection.loadSession({
          sessionId: stored.acp_session_id,
          cwd,
          mcpServers: this.#mcpFor(session.key),
          ...(meta ? { _meta: meta } : {}),
        });
        session.loading = false;
        session.cwd = cwd;
        this.#absorb(session, loaded);
        session.settled.mode = null;
        session.needsPreamble = false;
        session.status = "idle";
        this.#log(`resumed session ${session.key}`);
        this.#note(session, "session", "Resumed its previous session");
        await this.#restore(session, stored);
        return stored.acp_session_id;
      } catch (error) {
        session.loading = false;
        this.#byAcpId.delete(stored.acp_session_id);
        this.#log(`couldn't resume ${session.key} (${(error as Error).message}); starting fresh`);
      }
    }

    const created = await connection.newSession({
      cwd,
      mcpServers: this.#mcpFor(session.key),
      ...(meta ? { _meta: meta } : {}),
    });
    session.acpSessionId = created.sessionId;
    session.cwd = cwd;
    this.#byAcpId.set(created.sessionId, session);
    this.#absorb(session, created);
    // A session opens in the agent's permission mode once; where it goes from there is its own
    session.settled.mode = null;
    session.needsPreamble = true;
    session.status = "idle";
    this.#note(session, "session", "Opened a fresh session");
    await this.#persist(session, "open");
    if (stored) await this.#restore(session, stored);
    return created.sessionId;
  }

  #absorb(
    session: Session,
    response: {
      configOptions?: SessionConfigOption[] | null;
      modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string }> } | null;
    },
  ): void {
    if (response.configOptions) session.configOptions = response.configOptions;
    if (response.modes) {
      session.modes = {
        current: response.modes.currentModeId,
        options: response.modes.availableModes.map((m) => ({ value: m.id, name: m.name })),
      };
    }
    this.#syncChoices(session);
  }

  #syncChoices(session: Session): void {
    const model = findConfigOption(session.configOptions, "model", "model");
    session.model = (model?.currentValue as string | undefined) ?? session.model;
    const modeOption = findConfigOption(session.configOptions, "mode", "mode");
    if (modeOption && !session.modes) {
      session.modes = {
        current: modeOption.currentValue as string,
        options: flattenOptions(modeOption),
      };
    }
    session.mode = session.modes?.current ?? null;
    const reported = reportedOptions(
      this.#reported,
      session.configOptions,
      MODEL_SHORTLIST[this.#launched?.type as AgentType],
      session.modes?.options,
    );
    if (JSON.stringify(reported) !== JSON.stringify(this.#reported)) {
      this.#reported = reported;
      void this.#reportOptions();
    }
  }

  /** Tells the backend which models and effort levels the program offers */
  async #reportOptions(): Promise<void> {
    const runtime = this.agent.runtime;
    const launched = this.#launched;
    if (this.#status !== "running" || !runtime || !launched) return;
    // The owner saved another program since: these lists aren't its
    if (runtime.type !== launched.type || runtime.command !== launched.command) return;
    await this.#options.api
      .patch(`/agents/${this.agent.id}/runtime`, {
        status: this.#status,
        detail: null,
        config_options: this.#reported,
      })
      .catch((error: Error) => this.#log(`could not report options: ${error.message}`));
  }

  /** Puts a session on the model and effort it should run on; nothing is sent when it is there */
  #applyChoices(session: Session): Promise<void> {
    session.applying = session.applying
      .then(() => this.#apply(session))
      .catch((error: Error) => {
        this.#log(`couldn't set the model or effort of ${session.key}: ${error.message}`);
      });
    return session.applying;
  }

  async #apply(session: Session): Promise<void> {
    const wanted = wantedChoices(this.agent.runtime, session.pick, session.pickMode);
    // The model first: programs build the effort levels from the model in use
    for (const kind of ["model", "effort"] as const) {
      const connection = this.#connection;
      const sessionId = session.acpSessionId;
      const want = wanted[kind];
      if (!connection || !sessionId || !want) continue;
      const option = (kind === "model" ? modelOption : effortOption)(session.configOptions);
      const { change, missing } = choiceChange(option, want, session.settled[kind]);
      if (missing) {
        this.#log(`${session.key}: the agent offers no ${kind} like "${want}"`);
        session.settled[kind] = { want, got: option?.currentValue ?? null };
      }
      if (!change) continue;
      const response = await connection.setSessionConfigOption({ sessionId, ...change });
      session.configOptions = response.configOptions;
      this.#syncChoices(session);
      const now = (kind === "model" ? modelOption : effortOption)(session.configOptions);
      session.settled[kind] = { want, got: now?.currentValue ?? null };
      this.#scheduleLive();
    }
    // The mode once per session and per change: agents move on by themselves (out of plan, say)
    const mode = wanted.mode;
    if (!mode || !session.acpSessionId || session.settled.mode?.want === mode) return;
    const value = modeValue(session.modes?.options ?? [], mode);
    session.settled.mode = { want: mode, got: value ?? null };
    if (value === undefined) {
      this.#log(`${session.key}: the agent offers no permission mode like "${mode}"`);
    } else if (value !== session.mode) {
      await this.#setMode(session, value, false);
    }
  }

  /** Puts a resumed or re-created session back on the model and mode the owner chose */
  async #restore(
    session: Session,
    stored: { model: string | null; mode: string | null },
  ): Promise<void> {
    // A model set for the agent or picked for the conversation is applied when the turn starts
    const { model, mode } = wantedChoices(this.agent.runtime, session.pick, session.pickMode);
    if (!model && stored.model && stored.model !== session.model)
      await this.#setModel(session, stored.model, false).catch(() => {});
    if (!mode && stored.mode && stored.mode !== session.mode)
      await this.#setMode(session, stored.mode, false).catch(() => {});
  }

  async #persist(session: Session, status: "open" | "closed", withPick = false): Promise<void> {
    await this.#options.api
      .put(`/agents/${this.agent.id}/sessions/${encodeURIComponent(session.key)}`, {
        acp_session_id: session.acpSessionId,
        kind: sessionKind(session.key),
        status,
        model: session.model,
        mode: session.mode,
        handoff_note: session.handoff,
        cwd: session.cwd,
        // Only when the owner picked: a turn's save must not undo the backend clearing picks
        ...(withPick ? { pick_model: session.pick, pick_mode: session.pickMode } : {}),
      })
      .catch((error: Error) => this.#log(`could not save session: ${error.message}`));
    this.#persisted.set(session.key, {
      acp_session_id: session.acpSessionId,
      model: session.model,
      mode: session.mode,
      handoff_note: session.handoff,
      pick_model: session.pick,
      pick_mode: session.pickMode,
      cwd: session.cwd,
    });
  }

  // --- Delivering events ------------------------------------------------------------------------

  /** Queues an event for its session; the session works through its queue one turn at a time */
  deliver(delivery: Delivery): void {
    if (!this.#connection) return;
    const session = this.#session(delivery.routeKey);
    session.queue.push(delivery);
    this.#scheduleLive();
    void this.#drain(session);
  }

  async #drain(session: Session): Promise<void> {
    if (session.busy) return;
    session.busy = true;
    try {
      while (session.queue.length > 0 && this.#connection) {
        // Consecutive events for the same conversation go in one prompt
        const first = session.queue.shift() as Delivery;
        const batch = [first];
        while (
          !first.raw &&
          !first.capture &&
          session.queue[0] &&
          !session.queue[0].raw &&
          !session.queue[0].capture &&
          session.queue[0].replyTo === first.replyTo
        ) {
          batch.push(session.queue.shift() as Delivery);
        }
        await this.#turn(session, batch);
      }
    } finally {
      session.busy = false;
      this.#scheduleLive();
    }
  }

  async #turn(session: Session, batch: Delivery[]): Promise<void> {
    const first = batch[0] as Delivery;
    let sessionId: string;
    try {
      sessionId = await this.#open(session);
    } catch (error) {
      this.#log(`couldn't open session ${session.key}: ${(error as Error).message}`);
      session.status = "closed";
      return;
    }
    await this.#applyChoices(session);
    const conversation = first.replyTo ? await this.#conversation(first.replyTo) : null;
    session.turn = {
      id: randomUUID(),
      startedAt: Date.now(),
      firstChunkAt: null,
      firstOutputAt: null,
      model: session.model,
      effort: effortOption(session.configOptions)?.currentValue ?? null,
      permissionWaitMs: 0,
      permissionRequests: 0,
      toolCalls: 0,
      replyTo: first.replyTo,
      text: "",
      thought: "",
      tools: new Map(),
      canSend: conversation?.me.can_send ?? false,
      showThoughts: conversation?.me.show_thoughts ?? false,
      showToolCalls: conversation?.me.show_tool_calls ?? false,
      capture: first.capture,
      captured: "",
    };
    await this.#options.api
      .put(`/agents/${this.agent.id}/current`, {
        route_key: session.key,
        conversation_id: first.replyTo,
      })
      .catch(() => {});

    let text = batch.map((d) => d.text).join("\n\n");
    if (!first.raw && session.needsPreamble) {
      text = `${await this.#preamble(session)}\n\n${text}`;
      session.needsPreamble = false;
    }
    session.status = "working";
    session.lastActivity = Date.now();
    this.#resetIdle(session);
    this.#scheduleLive();
    // The whole prompt, preamble included: this is the context the agent actually got
    this.#note(session, "turn_start", text, {
      conversation_id: first.replyTo,
      events: batch.length,
    });
    session.turn.startedAt = Date.now();
    let response: PromptResponse | null = null;
    let failure: string | null = null;
    try {
      response =
        (await this.#connection?.prompt({ sessionId, prompt: [{ type: "text", text }] })) ?? null;
    } catch (error) {
      const message = (error as Error).message;
      failure = message;
      this.#log(`turn in ${session.key} failed: ${message}`);
      if (/session.*not found|unknown session/i.test(message)) {
        session.acpSessionId = null;
        session.status = "closed";
        session.needsPreamble = true;
      }
    } finally {
      await this.#flush(session);
      const turn = session.turn;
      session.turn = null;
      if (turn) {
        session.lastTurnId = turn.id;
        const endedAt = Date.now();
        // The prompt response is not validated on the way in: one bad count would be refused
        // by the backend along with every row sent beside it
        const reported = sanitizeUsage(response?.usage);
        // Some agents report only their last model call: their own record has the whole turn
        const whole =
          reported && this.#options.observability
            ? await (this.#options.engineUsage ?? wholeTurnUsage)(this.agent.runtime?.type, {
                sessionId,
                startedAt: turn.startedAt,
                endedAt,
                env: this.#agentEnv(),
                reported,
              }).catch(() => null)
            : null;
        this.#options.observability?.turn({
          ...this.#scope(session, sessionId),
          model: turn.model,
          effort: turn.effort,
          id: turn.id,
          startedAt: turn.startedAt,
          endedAt,
          firstChunkAt: turn.firstChunkAt,
          firstOutputAt: turn.firstOutputAt,
          permissionWaitMs: turn.permissionWaitMs,
          permissionRequests: turn.permissionRequests,
          meta: (response?._meta as Record<string, unknown> | null | undefined) ?? null,
          toolCalls: turn.toolCalls,
          stopReason: response?.stopReason ?? null,
          usage: whole?.usage ?? reported,
          ...(whole
            ? {
                usageScope: "turn" as const,
                usageSource: "engine_log" as const,
                modelCalls: whole.modelCalls,
                modelExact: whole.modelExact,
                reportedUsage: reported,
              }
            : {}),
          error: failure,
          conversationId: turn.replyTo,
          events: batch.length,
        });
      }
      // A permission wait or a failure may have changed it since; TS narrowed it to "working"
      const status = session.status as Session["status"];
      if (status === "working" || status === "waiting_permission") session.status = "idle";
      session.lastActivity = Date.now();
      await this.#persist(session, session.acpSessionId ? "open" : "closed");
      this.#note(session, "turn_end", "");
      if (turn?.capture) await turn.capture(turn.captured.trim());
      this.#scheduleLive();
    }
  }

  /** The environment the agent runs in: its own when it has one, else the connector's */
  #agentEnv(): Record<string, string | undefined> {
    const env = this.agent.runtime?.env ?? {};
    return Object.keys(env).length > 0 ? env : process.env;
  }

  /** What every observability row of a session says about where it came from */
  #scope(session: Session, sessionId: string): NewioScope {
    const effort = findConfigOption(session.configOptions, "thought_level", "thought_level");
    return {
      agent: this.agent,
      sessionId,
      routeKey: session.key,
      model: session.model,
      effort: (effort?.currentValue as string | undefined) ?? null,
      agentInfo: this.#init?.agentInfo ?? null,
    };
  }

  async #preamble(session: Session): Promise<string> {
    const { owner, memory } = await this.#options.api.get<{
      owner: NewioProfile | null;
      memory: NewioMemoryResponse | null;
    }>(`/agents/${this.agent.id}/context`);
    const handoff = session.handoff;
    session.handoff = null;
    return preamble({
      agent: this.agent,
      owner,
      mode: this.#mode,
      routeKey: session.key,
      memory,
      coordinator: this.agent.runtime?.coordinator ?? false,
      handoff,
      workingDir:
        pinnedConversation(session.key) && session.cwd !== this.agent.runtime?.cwd
          ? (session.cwd ?? undefined)
          : undefined,
    });
  }

  async #conversation(id: string): Promise<NewioConversation | null> {
    try {
      const { conversation } = await this.#options.api.get<{ conversation: NewioConversation }>(
        `/agents/${this.agent.id}/conversations/${id}`,
      );
      return conversation;
    } catch {
      return null;
    }
  }

  async #post(
    conversationId: string,
    kind: NewioMessage["kind"],
    body: string,
    privateTo: boolean,
    meta: Record<string, unknown> = {},
  ) {
    const { message } = await this.#options.api.post<{ message: NewioMessage }>(
      `/agents/${this.agent.id}/messages`,
      {
        id: randomUUID(),
        conversation_id: conversationId,
        kind,
        body,
        visible_to: privateTo ? this.agent.owner_id : null,
        meta,
      },
    );
    return message;
  }

  /** Posts what the agent said since the last boundary: its text as a reply, its thinking to the owner */
  async #flush(session: Session): Promise<void> {
    const turn = session.turn;
    if (!turn) return;
    const thought = turn.thought.trim();
    const text = turn.text.trim();
    turn.thought = "";
    turn.text = "";
    // Peek shows the agent's own view of its work, whatever the owner's thread toggles say
    if (thought) this.#note(session, "thought", thought);
    if (text) {
      this.#note(session, "text", text, {
        conversation_id: turn.replyTo,
        posted: !turn.capture && !!turn.replyTo && turn.canSend,
      });
    }
    if (turn.capture) {
      turn.captured += text ? `${text}\n` : "";
      return;
    }
    if (!turn.replyTo) return;
    try {
      if (thought && turn.showThoughts && this.agent.owner_id) {
        await this.#post(turn.replyTo, "thought", thought, true);
      }
      if (text && turn.canSend) await this.#post(turn.replyTo, "text", text, false);
    } catch (error) {
      this.#log(`couldn't post to ${turn.replyTo}: ${(error as Error).message}`);
    }
  }

  // --- What the agent sends back -----------------------------------------------------------------

  async #onUpdate({ sessionId, update }: SessionNotification): Promise<void> {
    const session = this.#byAcpId.get(sessionId);
    if (!session || session.loading) return;
    const turn = session.turn;
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        if (turn) turn.firstOutputAt ??= Date.now();
        if (turn) turn.firstChunkAt ??= Date.now();
        if (turn && update.content.type === "text") turn.text += update.content.text;
        return;
      case "agent_thought_chunk":
        if (turn) turn.firstOutputAt ??= Date.now();
        if (turn && update.content.type === "text") turn.thought += update.content.text;
        return;
      case "tool_call": {
        if (!turn) return;
        turn.toolCalls += 1;
        await this.#flush(session);
        this.#note(session, "tool_call", update.title, {
          tool_call_id: update.toolCallId,
          status: update.status ?? "pending",
        });
        if (turn.replyTo && turn.showToolCalls && this.agent.owner_id) {
          const message = await this.#post(turn.replyTo, "tool_call", update.title, true, {
            tool_call_id: update.toolCallId,
            status: update.status ?? "pending",
            tool_kind: update.kind ?? null,
          }).catch(() => null);
          if (message) turn.tools.set(update.toolCallId, message.id);
        }
        return;
      }
      case "tool_call_update": {
        if (update.status) {
          this.#note(session, "tool_update", update.title ?? "", {
            tool_call_id: update.toolCallId,
            status: update.status,
          });
        }
        const messageId = turn?.tools.get(update.toolCallId);
        if (messageId && (update.status || update.title)) {
          await this.#options.api
            .patch(`/messages/${messageId}`, {
              ...(update.title ? { body: update.title } : {}),
              meta: update.status ? { status: update.status } : {},
            })
            .catch(() => {});
        }
        return;
      }
      case "usage_update": {
        session.context = { used: update.used, size: update.size };
        this.#scheduleLive();
        const key = contextKey(update);
        if (key !== session.contextKey) {
          session.contextKey = key;
          this.#options.observability?.context({
            ...this.#scope(session, sessionId),
            id: randomUUID(),
            at: Date.now(),
            usage: update,
            // An update can be handled after its turn has returned: it is still that turn's
            turnId: turn?.id ?? session.lastTurnId,
            meta: (update._meta as Record<string, unknown> | null | undefined) ?? null,
          });
        }
        return;
      }
      case "current_mode_update":
        if (session.modes) session.modes.current = update.currentModeId;
        session.mode = update.currentModeId;
        this.#scheduleLive();
        return;
      case "config_option_update":
        session.configOptions = update.configOptions;
        this.#syncChoices(session);
        this.#scheduleLive();
        return;
      case "available_commands_update":
        session.commands = update.availableCommands.map((command) => command.name);
        this.#scheduleLive();
        return;
      default:
        return;
    }
  }

  /**
   * Asks the owner, as an owner-only message with the options and a countdown, in the
   * conversation the agent is working in (or their DM when they aren't in it). No answer in
   * time declines.
   */
  async #onPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const asked = Date.now();
    const session = this.#byAcpId.get(params.sessionId);
    const ownerId = this.agent.owner_id;
    if (!session || !ownerId) return { outcome: { outcome: "cancelled" } };
    let where = session.turn?.replyTo ?? null;
    if (where) {
      const conversation = await this.#conversation(where);
      if (!conversation?.members.some((member) => member.id === ownerId)) where = null;
    }
    where ??= await this.#ownerDmId();
    const timeout = this.#options.permissionMs ?? 5 * 60_000;
    const expires = new Date(Date.now() + timeout).toISOString();
    session.status = "waiting_permission";
    this.#scheduleLive();
    let message: NewioMessage;
    try {
      message = await this.#post(
        where,
        "permission_request",
        params.toolCall.title ?? "Permission request",
        true,
        {
          status: "pending",
          expires_at: expires,
          options: params.options.map((o) => ({
            optionId: o.optionId,
            name: o.name,
            kind: o.kind,
          })),
          tool_call_id: params.toolCall.toolCallId,
          tool_kind: params.toolCall.kind ?? null,
          input: params.toolCall.rawInput ?? null,
        },
      );
    } catch (error) {
      this.#log(`couldn't ask for permission: ${(error as Error).message}`);
      return { outcome: { outcome: "cancelled" } };
    }
    this.#note(session, "permission", message.body, {
      message_id: message.id,
      conversation_id: where,
      status: "pending",
      expires_at: expires,
    });
    const answer = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), timeout);
      this.#permissions.set(message.id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
    this.#permissions.delete(message.id);
    // The turn stood still from the moment it asked: that is the owner's time, not the model's
    if (session.turn) {
      session.turn.permissionWaitMs += Math.max(0, Date.now() - asked);
      session.turn.permissionRequests += 1;
    }
    if (session.status === "waiting_permission") session.status = "working";
    this.#scheduleLive();
    this.#note(session, "permission", message.body, {
      message_id: message.id,
      status: answer ? "answered" : "expired",
      answer,
    });
    if (!answer) {
      await this.#options.api
        .patch(`/messages/${message.id}`, { meta: { status: "expired" } })
        .catch(() => {});
      return { outcome: { outcome: "cancelled" } };
    }
    return { outcome: { outcome: "selected", optionId: answer } };
  }

  /** The owner answered a permission request (message.updated from the stream) */
  onMessageUpdated(message: NewioMessage): void {
    if (message.kind !== "permission_request" || message.sender_id !== this.agent.id) return;
    const resolve = this.#permissions.get(message.id);
    const meta = message.meta as { status?: string; answer?: string };
    if (resolve && meta.status === "answered" && meta.answer) resolve(meta.answer);
  }

  async #ownerDmId(): Promise<string> {
    if (!this.#ownerDm) {
      const { conversation_id } = await this.#options.api.post<{ conversation_id: string }>(
        `/agents/${this.agent.id}/owner-dm`,
      );
      this.#ownerDm = conversation_id;
    }
    return this.#ownerDm;
  }

  async #greet(): Promise<void> {
    if (!this.agent.owner_id) return;
    const dm = await this.#ownerDmId();
    this.deliver({
      routeKey: routeKeyFor(this.#mode, { kind: "message", conversation: { id: dm, kind: "dm" } }),
      replyTo: dm,
      text: systemEvent("startup", STARTUP_GREETING, dm),
    });
  }

  // --- Owner controls ---------------------------------------------------------------------------

  /** The sessions a control aims at: the one serving a conversation, else all open ones */
  async #targets(conversationId: string | undefined): Promise<Session[]> {
    if (!conversationId) return [...this.#sessions.values()].filter((s) => s.acpSessionId);
    const conversation = await this.#conversation(conversationId);
    if (!conversation) return [];
    const key = routeKeyFor(this.#mode, {
      kind: "message",
      conversation: {
        id: conversation.id,
        kind: conversation.kind,
        working_dir: conversation.working_dir,
      },
    });
    return [this.#session(key)];
  }

  async control(command: AgentControl): Promise<void> {
    switch (command.action) {
      case "interrupt":
        for (const session of await this.#targets(command.conversation_id)) {
          session.queue = [];
          for (const [id, resolve] of this.#permissions) {
            resolve(null);
            this.#permissions.delete(id);
          }
          if (session.busy && session.acpSessionId) {
            await this.#connection?.cancel({ sessionId: session.acpSessionId }).catch(() => {});
          }
        }
        this.#scheduleLive();
        return;
      case "new_session":
        for (const session of await this.#targets(command.conversation_id))
          await this.#rotate(session);
        return;
      case "compact":
        for (const session of await this.#targets(command.conversation_id)) {
          if (session.commands.includes("compact")) {
            this.deliver({ routeKey: session.key, replyTo: null, text: "/compact", raw: true });
          }
        }
        return;
      case "update_memory":
        if (!this.agent.memory_enabled) return;
        for (const session of await this.#targets(command.conversation_id)) {
          this.deliver({
            routeKey: session.key,
            replyTo: null,
            text: systemEvent("update_memory", UPDATE_MEMORY),
          });
        }
        return;
      case "set_model":
        for (const session of await this.#targets(command.conversation_id)) {
          await this.#open(session).catch(() => {});
          // The owner's pick for this conversation, which outranks the agent's own model
          session.pick = command.value;
          await this.#setModel(session, command.value, false).catch((error: Error) =>
            this.#log(`set model failed: ${error.message}`),
          );
          if (session.acpSessionId) await this.#persist(session, "open", true);
        }
        return;
      case "set_mode":
        for (const session of await this.#targets(command.conversation_id)) {
          await this.#open(session).catch(() => {});
          session.pickMode = command.value;
          session.settled.mode = { want: command.value, got: command.value };
          await this.#setMode(session, command.value, false).catch((error: Error) =>
            this.#log(`set mode failed: ${error.message}`),
          );
          if (session.acpSessionId) await this.#persist(session, "open", true);
        }
        return;
      default:
        return;
    }
  }

  async #setModel(session: Session, value: string, save: boolean): Promise<void> {
    const option = findConfigOption(session.configOptions, "model", "model");
    if (!option || !session.acpSessionId || !this.#connection) return;
    const response = await this.#connection.setSessionConfigOption({
      sessionId: session.acpSessionId,
      configId: option.id,
      value,
    });
    session.configOptions = response.configOptions;
    this.#syncChoices(session);
    if (save) await this.#persist(session, "open");
    this.#scheduleLive();
  }

  async #setMode(session: Session, value: string, save: boolean): Promise<void> {
    if (!session.acpSessionId || !this.#connection) return;
    const option = findConfigOption(session.configOptions, "mode", "mode");
    if (option) {
      const response = await this.#connection.setSessionConfigOption({
        sessionId: session.acpSessionId,
        configId: option.id,
        value,
      });
      session.configOptions = response.configOptions;
    } else {
      await this.#connection.setSessionMode({ sessionId: session.acpSessionId, modeId: value });
    }
    if (session.modes) session.modes.current = value;
    session.mode = value;
    if (save) await this.#persist(session, "open");
    this.#scheduleLive();
  }

  /**
   * A fresh context window: the old session writes memory and a handoff note, closes, and the
   * next turn opens a new session that starts from memory plus that note.
   */
  async #rotate(session: Session): Promise<void> {
    if (!session.acpSessionId) {
      session.needsPreamble = true;
      return;
    }
    this.deliver({
      routeKey: session.key,
      replyTo: null,
      text: systemEvent("rotate", HANDOFF),
      capture: async (note) => {
        await this.#close(session);
        session.handoff = note || null;
        this.#persisted.set(session.key, {
          acp_session_id: null,
          model: session.model,
          mode: session.mode,
          handoff_note: session.handoff,
          pick_model: session.pick,
          pick_mode: session.pickMode,
          cwd: session.cwd,
        });
        await this.#persist(session, "closed");
        this.#log(`rotated ${session.key}`);
        this.#note(session, "session", "Rotated: the next turn starts a fresh context window");
      },
    });
  }

  async #close(session: Session): Promise<void> {
    const id = session.acpSessionId;
    if (id && this.#init?.agentCapabilities?.sessionCapabilities?.close) {
      await this.#connection?.closeSession({ sessionId: id }).catch(() => {});
    }
    if (id) this.#byAcpId.delete(id);
    session.acpSessionId = null;
    session.status = "closed";
    session.needsPreamble = true;
    session.context = null;
    session.contextKey = null;
    this.#scheduleLive();
  }

  /** After an hour quiet: write memory, then close (only when the agent can close sessions) */
  #resetIdle(session: Session): void {
    if (session.idle) clearTimeout(session.idle);
    const idleMs = this.#options.idleMs ?? 60 * 60_000;
    if (!this.#init?.agentCapabilities?.sessionCapabilities?.close) return;
    session.idle = setTimeout(() => {
      if (session.busy || session.queue.length) return;
      const close = async () => {
        await this.#close(session);
        await this.#persist(session, "closed");
        this.#log(`closed idle session ${session.key}`);
        this.#note(session, "session", "Closed after a period of inactivity");
      };
      if (this.agent.memory_enabled) {
        this.deliver({
          routeKey: session.key,
          replyTo: null,
          text: systemEvent("session_end", SESSION_END),
          capture: close,
        });
      } else {
        void close();
      }
    }, idleMs);
    session.idle.unref?.();
  }

  // --- Live state ---------------------------------------------------------------------------------

  #activity: NewioActivity[] = [];
  #activityTimer: ReturnType<typeof setTimeout> | null = null;

  /** Records something the agent did, for its owner's Peek window; sent in small batches */
  #note(
    session: Session,
    type: NewioActivity["type"],
    text: string,
    meta?: Record<string, unknown>,
  ) {
    this.#activity.push({
      id: randomUUID(),
      at: new Date().toISOString(),
      route_key: session.key,
      type,
      text: text.slice(0, 40_000),
      ...(meta ? { meta } : {}),
    });
    if (this.#activityTimer) return;
    this.#activityTimer = setTimeout(() => {
      this.#activityTimer = null;
      const items = this.#activity.splice(0);
      void this.#options.api.post(`/agents/${this.agent.id}/activity`, { items }).catch(() => {});
    }, 150);
  }

  #scheduleLive(): void {
    if (this.#liveTimer) return;
    this.#liveTimer = setTimeout(() => {
      this.#liveTimer = null;
      void this.#options.api.put(`/agents/${this.agent.id}/live`, this.liveState()).catch(() => {});
    }, 200);
  }

  liveState(): NewioLiveState {
    const sessions: NewioLiveSession[] = [...this.#sessions.values()].map((session) => {
      const model = findConfigOption(session.configOptions, "model", "model");
      const effort = effortOption(session.configOptions);
      return {
        route_key: session.key,
        kind: sessionKind(session.key),
        conversation_id: session.turn?.replyTo ?? null,
        status: session.status,
        context: session.context,
        queued: session.queue.length,
        model: model ? { current: session.model, options: flattenOptions(model) } : null,
        effort: effort ? { current: effort.currentValue, options: flattenOptions(effort) } : null,
        pick: session.pick,
        pick_mode: session.pickMode,
        mode: session.modes,
        commands: session.commands,
        last_activity_at: new Date(session.lastActivity).toISOString(),
      };
    });
    return {
      agent_id: this.agent.id,
      status: this.#status,
      session_mode: this.#mode,
      sessions,
      updated_at: new Date().toISOString(),
    };
  }
}
