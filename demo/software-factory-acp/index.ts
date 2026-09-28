/**
 * ACP agent that runs a software factory's AI Developer Workflows (ADWs).
 *
 *   npx -y stdio-to-ws "node demo/software-factory-acp/index.ts --workspace $PWD" --port 3009
 *
 * Deterministic code (this file, runner.ts, execute.ts, gates.ts, permissions.ts) controls the
 * phase sequence; the ACP agents wired in via roster.ts are limited nodes inside each phase.
 * "Agent proposes, code disposes": every agent reply is a typed JSON envelope, checked by gates,
 * with writes enforced against a git snapshot and everything traced to the backend.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Readable, Writable } from "node:stream";
import {
  type Agent,
  AgentSideConnection,
  type CancelNotification,
  type InitializeResponse,
  type ListSessionsRequest,
  type ListSessionsResponse,
  type LoadSessionRequest,
  type LoadSessionResponse,
  type NewSessionRequest,
  type NewSessionResponse,
  ndJsonStream,
  type PlanEntry,
  PROTOCOL_VERSION,
  type PromptRequest,
  type PromptResponse,
  RequestError,
  type SessionUpdate,
  type SetSessionConfigOptionRequest,
  type SetSessionConfigOptionResponse,
} from "@agentclientprotocol/sdk";
import { FACTORY_META_KEY } from "../lib/factory-meta.ts";
import {
  appendEventTo,
  type BaseSessionRecord,
  listRecordsIn,
  readEventsFrom,
  readRecordFrom,
  sessionDirIn,
  sessionsRoot,
  sessionTitle,
  sessionInfo as sharedSessionInfo,
  writeRecordTo,
} from "../lib/session-log.ts";
import { sessionFolder } from "../lib/workspace-path.ts";
import {
  ADW_CONFIG_ID,
  type AdwId,
  adwById,
  factoryCommands,
  factoryConfigOptions,
  type PlannedPhase,
  parseAdwCommand,
  ROSTER_CONFIG_ID,
  type RoleName,
} from "./adw-catalog.ts";
import { ADW_FUNCTIONS } from "./adws/index.ts";
import { NodeGit } from "./git.ts";
import { MemberPool } from "./member-pool.ts";
import {
  type PhaseOutcome,
  phaseToolCall,
  planEntries,
  type RunSummary,
  summaryMarkdown,
} from "./progress.ts";
import { resolveRoster, validateRoster } from "./roster.ts";
import { Run } from "./runner.ts";
import { createTracer, type FactoryTracer } from "./tracer.ts";
import {
  ensureFactoryGitignore,
  WorkspaceLock,
  WorkspaceLockedError,
  workspaceLockPath,
} from "./workspace-lock.ts";

const SESSIONS_SUBDIR = ".factory/acp-sessions";
const DEFAULT_ADW: AdwId = "prompt";
const DEFAULT_ROSTER = "claude-only";

interface FactorySessionRecord extends BaseSessionRecord {
  adwId: AdwId;
  rosterId: string;
}

interface ActiveRun {
  run: Run;
  abort: AbortController;
  lock: WorkspaceLock;
  outcomes: Map<string, PhaseOutcome>;
  plannedPhases: PlannedPhase[];
  adwName: string;
}

interface Session {
  id: string;
  workspace: string;
  sessionsDir: string; // sessionsRoot(workspace, SESSIONS_SUBDIR)
  dir: string; // this session's own directory within sessionsDir
  record: FactorySessionRecord;
  active: ActiveRun | undefined;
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

class FactoryAgent implements Agent {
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
        loadSession: true,
        promptCapabilities: { image: false, audio: false, embeddedContext: true },
        sessionCapabilities: { list: {} },
      },
      agentInfo: { name: "software-factory-acp", title: "Software Factory", version: "0.1.0" },
      authMethods: [],
    };
  }

  async authenticate(): Promise<void> {}

  async newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
    const workspace = this.#workspaceFor(params.cwd);
    const sessionsDirPath = sessionsRoot(this.#stateRoot(workspace), SESSIONS_SUBDIR);
    const id = randomBytes(16).toString("hex");
    const now = new Date().toISOString();
    const record: FactorySessionRecord = {
      id,
      workspace,
      adwId: DEFAULT_ADW,
      rosterId: DEFAULT_ROSTER,
      createdAt: now,
      updatedAt: now,
    };
    const dir = sessionDirIn(sessionsDirPath, id);
    writeRecordTo(dir, record);
    this.#sessions.set(id, {
      id,
      workspace,
      sessionsDir: sessionsDirPath,
      dir,
      record,
      active: undefined,
    });

    // Sent shortly after returning, mirroring the ACP pattern of announcing commands once the
    // session is registered, so a client that renders them immediately still has somewhere to
    // route session/prompt to.
    setTimeout(() => {
      void this.#connection
        .sessionUpdate({
          sessionId: id,
          update: {
            sessionUpdate: "available_commands_update",
            availableCommands: factoryCommands(),
          },
        })
        .catch(() => {});
    }, 0);

    return { sessionId: id, configOptions: factoryConfigOptions(record.adwId, record.rosterId) };
  }

  async listSessions(params: ListSessionsRequest): Promise<ListSessionsResponse> {
    const folder = params.cwd ? resolve(params.cwd) : undefined;
    const stateRoot = this.#stateRoot(folder ?? process.cwd());
    const sessionsDirPath = sessionsRoot(stateRoot, SESSIONS_SUBDIR);
    const records = listRecordsIn<FactorySessionRecord>(sessionsDirPath, folder).filter(
      (record) => record.title,
    );
    return {
      sessions: records.map((record) =>
        sharedSessionInfo(record, record.workspace, "Untitled factory run"),
      ),
    };
  }

  async loadSession(params: LoadSessionRequest): Promise<LoadSessionResponse> {
    const stateRoot = this.#stateRoot(resolve(params.cwd));
    const sessionsDirPath = sessionsRoot(stateRoot, SESSIONS_SUBDIR);
    const dir = sessionDirIn(sessionsDirPath, params.sessionId);
    const record = readRecordFrom<FactorySessionRecord>(dir);
    if (!record) throw RequestError.resourceNotFound(params.sessionId);

    const workspace = existsSync(record.workspace)
      ? resolve(record.workspace)
      : this.#workspaceFor(params.cwd);
    const session: Session = {
      id: params.sessionId,
      workspace,
      sessionsDir: sessionsDirPath,
      dir,
      record,
      active: undefined,
    };
    this.#sessions.set(session.id, session);

    for (const update of readEventsFrom(dir)) {
      await this.#connection.sessionUpdate({ sessionId: session.id, update });
    }
    return { configOptions: factoryConfigOptions(record.adwId, record.rosterId) };
  }

  async setSessionConfigOption(
    params: SetSessionConfigOptionRequest,
  ): Promise<SetSessionConfigOptionResponse> {
    const session = this.#session(params.sessionId);
    if (typeof params.value !== "string") throw RequestError.invalidParams(params);

    if (params.configId === ADW_CONFIG_ID) {
      const adw = adwById(params.value);
      if (!adw) throw RequestError.invalidParams(params, `Unknown ADW ${params.value}`);
      session.record.adwId = adw.id;
      writeRecordTo(session.dir, session.record);
      await this.#notify(session, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `\n_ADW switched to ${adw.name}._\n` },
      });
    } else if (params.configId === ROSTER_CONFIG_ID) {
      session.record.rosterId = params.value;
      writeRecordTo(session.dir, session.record);
      await this.#notify(session, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `\n_Roster switched to ${params.value}._\n` },
      });
    } else {
      throw RequestError.invalidParams(params);
    }

    return { configOptions: factoryConfigOptions(session.record.adwId, session.record.rosterId) };
  }

  async prompt(params: PromptRequest): Promise<PromptResponse> {
    const session = this.#session(params.sessionId);
    if (session.active)
      throw RequestError.invalidRequest(undefined, "A run is already active on this session");

    const text = promptText(params.prompt);
    if (!session.record.title) {
      session.record.title = sessionTitle(text);
      writeRecordTo(session.dir, session.record);
    }
    this.#appendEvent(session, {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text },
    });

    const parsed = parseAdwCommand(text);
    const adwId = parsed.adwId ?? session.record.adwId;
    const adwSpec = adwById(adwId);
    if (!adwSpec) throw RequestError.invalidParams(params, `Unknown ADW ${adwId}`);

    const roster = resolveRoster(session.record.rosterId);
    const problems = validateRoster(roster, adwSpec.requiredRoles);
    if (problems.length > 0) {
      const message = `Roster "${roster.id}" isn't ready for ${adwSpec.name}:\n${problems.map((p) => `- ${p}`).join("\n")}`;
      await this.#notify(session, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: message },
      });
      throw RequestError.invalidRequest(undefined, message);
    }

    const adwRunId = randomBytes(4).toString("hex");
    const lockPath = workspaceLockPath(session.workspace);
    let lock: WorkspaceLock;
    try {
      lock = new WorkspaceLock(lockPath);
      lock.acquire(adwRunId);
    } catch (error) {
      if (error instanceof WorkspaceLockedError) {
        await this.#notify(session, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `\n${error.message}\n` },
        });
        throw RequestError.invalidRequest(undefined, error.message);
      }
      throw error;
    }

    ensureFactoryGitignore(session.workspace);

    const abort = new AbortController();
    const runSessionDir = sessionDirIn(
      sessionsRoot(session.workspace, ".factory/sessions"),
      adwRunId,
    );
    const outcomes = new Map<string, PhaseOutcome>();
    for (const p of adwSpec.plannedPhases)
      outcomes.set(p.name, { name: p.name, status: "pending" });

    const eventsLogPath = `${runSessionDir}/events.jsonl`;
    const tracer: FactoryTracer = createTracer({ adwId: adwRunId, eventsLogPath });

    // MemberPool's onUpdate needs `run` before `run` exists (both feed each other); `run` is
    // assigned right after construction, and the closure below isn't invoked until later.
    let run: Run;
    const members = new MemberPool(roster.roles, session.workspace, {
      onUpdate: (role: RoleName, update: SessionUpdate) => run?.trackerFor(role).observe(update),
    });

    const sendPlan = () => {
      const entries: PlanEntry[] = planEntries(adwSpec.plannedPhases, [...outcomes.values()]);
      void this.#notify(session, { sessionUpdate: "plan", entries }).catch(() => {});
    };

    run = new Run({
      adwId: adwRunId,
      adw: adwSpec.id,
      rosterId: roster.id,
      roster,
      workspace: session.workspace,
      git: new NodeGit(session.workspace),
      members,
      tracer,
      sessionDir: runSessionDir,
      acpSessionId: session.id,
      signal: abort.signal,
      onPhaseStart: (phase) => {
        outcomes.set(phase.name, { name: phase.name, status: "running" });
        sendPlan();
        // phaseToolCall's kind mapping (builder->edit, other agent roles->think, code->execute)
        // reads off the ADW catalog's own PhaseKind ("agent"/"code"/"engineer"), which is a
        // different vocabulary from the trace's FactoryPhaseKind on Phase itself, so the planned
        // phase entry (matched by name) is looked up rather than reusing `phase.kind` directly.
        const planned = adwSpec.plannedPhases.find((p) => p.name === phase.name);
        void this.#notify(
          session,
          phaseToolCall(
            adwRunId,
            {
              phaseId: phase.phaseId,
              name: phase.name,
              kind: planned?.kind ?? "agent",
              owner: planned?.owner,
            },
            phase.owner,
          ),
        ).catch(() => {});
      },
      onPhaseEnd: (phase, outcome) => {
        outcomes.set(phase.name, {
          name: phase.name,
          status: outcome.status,
          error: outcome.error,
        });
        sendPlan();
        void this.#notify(session, {
          sessionUpdate: "tool_call_update",
          toolCallId: `${adwRunId}:${phase.phaseId}`,
          status: outcome.status === "success" ? "completed" : "failed",
          _meta: {
            [FACTORY_META_KEY]: {
              adwId: adwRunId,
              phaseId: phase.phaseId,
              passed: outcome.status === "success",
            },
          },
        }).catch(() => {});
      },
    });

    session.active = {
      run,
      abort,
      lock,
      outcomes,
      plannedPhases: adwSpec.plannedPhases,
      adwName: adwSpec.name,
    };

    tracer.run({
      adw: adwSpec.id,
      roster_id: roster.id,
      status: "running",
      acp_session_id: session.id,
      workspace: session.workspace,
      started_at: run.startedAt,
    });
    tracer.event({ type: "run_start", message: text });
    sendPlan();

    let finalStatus: "success" | "fail" | "cancelled" = "fail";
    let reason: string | undefined;
    try {
      const result = await ADW_FUNCTIONS[adwSpec.id](run, parsed.prompt || text, {
        agent: parsed.agent,
      });
      finalStatus = run.finish(result.accepted, result.reason);
      reason = result.reason;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      finalStatus = run.finish(false, message);
      reason = message;
    } finally {
      members.closeAll();
      lock.release();
      await tracer.flush();
      session.active = undefined;
    }

    const summary: RunSummary = {
      adwId: adwRunId,
      adw: adwSpec.name,
      status: finalStatus,
      reason,
      phases: [...outcomes.values()].map((o) => ({ name: o.name, status: o.status })),
    };
    await this.#notify(session, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: `\n${summaryMarkdown(summary)}\n` },
    });

    return { stopReason: abort.signal.aborted ? "cancelled" : "end_turn" };
  }

  async cancel(params: CancelNotification): Promise<void> {
    const session = this.#sessions.get(params.sessionId);
    if (!session?.active) return;
    session.active.abort.abort();
    await session.active.run.members.cancelAll();
  }

  #session(sessionId: string): Session {
    const session = this.#sessions.get(sessionId);
    if (!session) throw RequestError.resourceNotFound(sessionId);
    return session;
  }

  #appendEvent(session: Session, update: SessionUpdate): void {
    appendEventTo(session.dir, update);
  }

  #notify(session: Session, update: SessionUpdate) {
    this.#appendEvent(session, update);
    return this.#connection.sessionUpdate({ sessionId: session.id, update });
  }

  #workspaceFor(cwd: string): string {
    try {
      return sessionFolder(cwd, this.#workspace);
    } catch (error) {
      throw RequestError.invalidParams({ cwd }, (error as Error).message);
    }
  }

  #stateRoot(folder: string): string {
    return resolve(this.#workspace && existsSync(this.#workspace) ? this.#workspace : folder);
  }

  shutdown(): void {
    for (const session of this.#sessions.values()) {
      if (!session.active) continue;
      session.active.abort.abort();
      session.active.run.finish(false, "factory process closed");
      session.active.run.members.closeAll();
      session.active.lock.release();
      void session.active.run.tracer.close(2000);
    }
  }
}

const input = Writable.toWeb(process.stdout);
const output = Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;
let agent: FactoryAgent | undefined;
const connection = new AgentSideConnection(
  (conn) => {
    agent = new FactoryAgent(conn);
    return agent;
  },
  ndJsonStream(input, output),
);
void connection.closed.then(() => agent?.shutdown());

process.on("SIGTERM", () => agent?.shutdown());
process.on("SIGINT", () => agent?.shutdown());
