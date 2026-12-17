/**
 * ACP agent that runs a software factory's AI Developer Workflows (ADWs).
 *
 *   node demo/hub/cli.ts --port 3009 --guard software-factory -- node demo/software-factory-acp/index.ts --workspace $PWD
 *
 * A TypeScript port of super-simple-software-factory (branch `example`). Deterministic code
 * (adws/*.ts, runner.ts, agents.ts, gates.ts, permissions.ts) controls the phase sequence; the
 * ACP agents a config (configs/*.yaml) casts as planner, builder, scout, reviewer and documenter
 * are limited nodes inside each phase. "Agent proposes, code disposes": every agent reply is a
 * typed JSON envelope, checked by gates, with writes enforced against a git snapshot and every
 * event traced to the backend the Software Factory view polls.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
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
import { FACTORY_OUTPUTS_KEY } from "../lib/factory-meta.ts";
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
  CONFIG_CONFIG_ID,
  DEFAULT_CONFIG_ID,
  factoryCommands,
  factoryConfigOptions,
  parseAdwCommand,
} from "./adw-catalog.ts";
import { ADW_FUNCTIONS, adwEnv } from "./adws/index.ts";
import type { AdwOutputs } from "./adws/types.ts";
import { imageBlocks, saveAttachments, withAttachments } from "./attachments.ts";
import { ConfigError, listConfigs, loadConfig, type SssfConfig, validateConfig } from "./config.ts";
import { FaultPlan, parseFaults } from "./faults.ts";
import { NodeGit } from "./git.ts";
import { MemberPool } from "./member-pool.ts";
import { procMemory, watchMemory } from "./memory-guard.ts";
import { createFactoryObservability, observabilityEndpoint } from "./observability.ts";
import {
  createActivityThrottle,
  interruptedUpdate,
  openStages,
  type PhaseOutcome,
  phaseToolCall,
  planEntries,
  stageLabel,
  stageUpdate,
  startLine,
  summaryLine,
} from "./progress.ts";
import { engineerName, type Phase, Run } from "./runner.ts";
import { createTracer } from "./tracer.ts";
import {
  ensureFactoryGitignore,
  liveRunId,
  WorkspaceLock,
  WorkspaceLockedError,
  workspaceLockPath,
} from "./workspace-lock.ts";

const SESSIONS_SUBDIR = ".factory/acp-sessions";
const DEFAULT_ADW: AdwId = "prompt";

interface FactorySessionRecord extends BaseSessionRecord {
  adwId: AdwId;
  configId: string;
}

interface ActiveRun {
  run: Run;
  abort: AbortController;
  lock: WorkspaceLock;
  /** Stages opened in the chat and not yet closed, by tool call id */
  open: Map<string, Phase>;
  /** Sends the terminal update for every stage still open (a run that ended without closing them) */
  closeOpen: (reason: string) => void;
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

/**
 * Upstream's resolve_prompt: a request that names a file in the workspace (a spec, a
 * requests/*.md written by the orchestrator) is that file's contents; anything else is inline.
 */
function resolvePrompt(workspace: string, text: string): string {
  const candidate = text.trim();
  if (!candidate || candidate.includes("\n") || candidate.length > 500) return text;
  try {
    const path = resolve(workspace, candidate);
    if (existsSync(path) && statSync(path).isFile()) return readFileSync(path, "utf8");
  } catch {
    // not a path
  }
  return text;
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
        promptCapabilities: { image: true, audio: false, embeddedContext: true },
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
      configId: DEFAULT_CONFIG_ID,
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

    return { sessionId: id, configOptions: this.#configOptions(record) };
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
    // A session recorded before configs replaced rosters starts on the default config
    record.configId ??= DEFAULT_CONFIG_ID;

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

    const replayed = readEventsFrom(dir);
    for (const update of replayed) {
      await this.#connection.sessionUpdate({ sessionId: session.id, update });
    }
    // A run that died mid-stage left cards no update will ever close; close them once, on record.
    // ...unless that run is still going in another factory process: its own updates close them.
    for (const stage of openStages(replayed, liveRunId(workspace))) {
      await this.#notify(session, interruptedUpdate(stage));
    }
    return { configOptions: this.#configOptions(record) };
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
    } else if (params.configId === CONFIG_CONFIG_ID) {
      const preset = listConfigs(session.workspace).find((c) => c.id === params.value);
      if (!preset) throw RequestError.invalidParams(params, `Unknown config ${params.value}`);
      session.record.configId = preset.id;
      writeRecordTo(session.dir, session.record);
      await this.#notify(session, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `\n_Config switched to ${preset.name}._\n` },
      });
    } else {
      throw RequestError.invalidParams(params);
    }

    return { configOptions: this.#configOptions(session.record) };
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
    const request = resolvePrompt(session.workspace, parsed.adwId ? parsed.prompt : text);

    // Injected faults exist to prove a run repairs itself: only an ADW built for that takes them
    let faults: FaultPlan | undefined;
    if (parsed.fault) {
      const refusal = !adwSpec.acceptsFaults
        ? `${adwSpec.name} doesn't take --fault: only an ADW built to test recovery does`
        : undefined;
      try {
        if (refusal) throw new Error(refusal);
        faults = new FaultPlan(parseFaults(parsed.fault));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.#say(session, message);
        throw RequestError.invalidRequest(undefined, message);
      }
    }

    // Fail fast (upstream's agents.validate): nothing spawns against a half-valid config.
    const configId = parsed.config ?? session.record.configId;
    const required = adwSpec.id === "prompt" ? [parsed.agent ?? "builder"] : adwSpec.requiredAgents;
    let cfg: SssfConfig;
    try {
      cfg = loadConfig(configId, session.workspace);
      // An ADW written for its own roster runs on it when the chosen one can't staff it
      const lacking = required.filter((name) => !cfg.agents.some((a) => a.name === name));
      if (adwSpec.roster && lacking.length > 0 && cfg.id !== adwSpec.roster) {
        cfg = loadConfig(adwSpec.roster, session.workspace);
        await this.#say(
          session,
          `_${adwSpec.name} runs on the ${adwSpec.roster} roster: ${configId} has no ${lacking.join(", ")}._`,
        );
      }
    } catch (error) {
      const message = error instanceof ConfigError ? error.message : String(error);
      await this.#say(session, message);
      throw RequestError.invalidRequest(undefined, message);
    }
    const problems = validateConfig(cfg, required);
    if (problems.length > 0) {
      const shown = problems.slice(0, 3).map((p) => `- ${p}`);
      if (problems.length > 3) shown.push(`- +${problems.length - 3} more`);
      const message = `Config ${cfg.id} can't run ${adwSpec.name}:\n${shown.join("\n")}`;
      await this.#say(session, message);
      throw RequestError.invalidRequest(undefined, message);
    }

    const adwRunId = randomBytes(4).toString("hex");
    let lock: WorkspaceLock;
    try {
      lock = new WorkspaceLock(workspaceLockPath(session.workspace));
      lock.acquire(adwRunId);
    } catch (error) {
      if (error instanceof WorkspaceLockedError) {
        const message = `workspace busy: run ${error.holder.adwId} is active -- wait for it or cancel it`;
        await this.#say(session, message);
        throw RequestError.invalidRequest(undefined, message);
      }
      throw error;
    }
    ensureFactoryGitignore(session.workspace);

    const abort = new AbortController();
    const git = new NodeGit(session.workspace);
    const sessionDir = join(session.workspace, cfg.defaults.data_dir, "sessions", adwRunId);
    let attachments: string[];
    try {
      attachments = saveAttachments(imageBlocks(params.prompt), sessionDir, session.workspace);
    } catch (error) {
      lock.release();
      const message = `could not save the attached images: ${error instanceof Error ? error.message : String(error)}`;
      await this.#say(session, message);
      throw RequestError.internalError(undefined, message);
    }
    const tracerApi = process.env.FACTORY_API_URL ?? cfg.observability.api;
    const tracer = createTracer({
      adwId: adwRunId,
      apiUrl: tracerApi,
      eventsLogPath: join(sessionDir, "events.jsonl"),
    });
    const observability = createFactoryObservability({
      endpoint: observabilityEndpoint(tracerApi),
    });

    // The pool's onUpdate needs `run`, which needs the pool: `run` is assigned right below, and
    // no member speaks before the first phase opens.
    let run: Run | undefined;
    const members = new MemberPool(cfg.agents, session.workspace, {
      onUpdate: (agent, update) => run?.onMemberUpdate(agent, update),
    });

    const outcomes: PhaseOutcome[] = [];
    const open = new Map<string, Phase>();
    const callId = (phase: Phase) => `${adwRunId}:${phase.phaseId}`;
    const info = (phase: Phase) => ({
      phaseId: phase.phaseId,
      name: phase.params.name,
      kind: phase.params.kind,
      owner: phase.params.owner,
      attempt: phase.attempt,
      retries: phase.params.retries,
    });
    // One activity line per stage every 750ms, the latest winning, and never after it ends
    const activity = createActivityThrottle((phaseId, line) => {
      const phase = [...open.values()].find((p) => p.phaseId === phaseId);
      if (!phase) return;
      void this.#notify(
        session,
        stageUpdate(adwRunId, info(phase), { status: "in_progress", activity: line }),
      ).catch(() => {});
    });
    const closeOpen = (reason: string) => {
      activity.clearAll();
      for (const phase of open.values()) {
        void this.#notify(
          session,
          interruptedUpdate(
            {
              toolCallId: callId(phase),
              adwId: adwRunId,
              phaseId: phase.phaseId,
              name: stageLabel(info(phase)),
              durationMs: Date.now() - Date.parse(phase.startedAt),
            },
            reason,
          ),
        ).catch(() => {});
      }
      open.clear();
    };
    const sendPlan = () => {
      const entries: PlanEntry[] = planEntries(adwSpec.plannedPhases, outcomes);
      void this.#notify(session, { sessionUpdate: "plan", entries }).catch(() => {});
    };
    const outcomeOf = (phase: Phase): PhaseOutcome => ({
      name: phase.params.name,
      kind: phase.params.kind,
      status: phase.status === "queued" ? "running" : phase.status,
      error: phase.error,
    });

    run = new Run({
      adwId: adwRunId,
      adw: adwSpec,
      cfg,
      workspace: session.workspace,
      git,
      members,
      tracer,
      observability,
      sessionDir,
      attachments,
      engineer: await engineerName(git),
      acpSessionId: session.id,
      signal: abort.signal,
      faults,
      onPhaseStart: (phase) => {
        outcomes.push(outcomeOf(phase));
        open.set(callId(phase), phase);
        sendPlan();
        void this.#notify(session, phaseToolCall(adwRunId, info(phase))).catch(() => {});
      },
      onPhaseEnd: (phase) => {
        const index = outcomes.findIndex((o) => o.name === phase.params.name);
        if (index !== -1) outcomes[index] = outcomeOf(phase);
        activity.clear(phase.phaseId);
        open.delete(callId(phase));
        sendPlan();
        const ok = phase.status === "success";
        const summary = ok ? phase.summary : (phase.error?.split("\n")[0] ?? "failed");
        const durationMs = phase.endedAt
          ? Math.max(0, Date.parse(phase.endedAt) - Date.parse(phase.startedAt))
          : undefined;
        void this.#notify(
          session,
          stageUpdate(adwRunId, info(phase), {
            status: ok ? "completed" : "failed",
            // "recovered" is set later, by the round that repairs it: never at a phase's end
            outcome: phase.outcome === "recovered" ? undefined : phase.outcome,
            summary,
            durationMs,
          }),
        ).catch(() => {});
      },
      onActivity: (phase, line) => activity.push(phase.phaseId, line),
    });
    session.active = { run, abort, lock, open, closeOpen };
    run.start();
    sendPlan();
    await this.#say(session, startLine(adwSpec.name, adwRunId, cfg.id));
    // The VM freezes when RAM and swap run out: cancel the run first, cleanly
    const stopWatching = watchMemory(procMemory, (why) => {
      tracer.event({
        type: "error",
        phase_id: null,
        name: "memory_guard",
        payload: { reason: why },
      });
      void this.#say(session, `Cancelling the run: ${why}.`).catch(() => {});
      abort.abort();
      void run.members.cancelAll();
    });

    let reason: string | undefined;
    let note: string | undefined;
    let outputs: AdwOutputs | undefined;
    try {
      const result = await ADW_FUNCTIONS[adwSpec.id](adwEnv(run), {
        prompt: withAttachments(request, attachments),
        agent: parsed.agent,
        base: parsed.base,
        branch: parsed.branch,
      });
      run.finish(result.accepted, result.reason);
      reason = result.accepted ? undefined : result.reason;
      note = result.note;
      outputs = result.accepted ? result.outputs : undefined;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
      run.finish(false, reason);
    } finally {
      stopWatching();
      closeOpen("interrupted");
      members.closeAll();
      lock.release();
      await Promise.all([tracer.close(5000), observability.close(5000)]);
      session.active = undefined;
    }

    const failed = run.phases.find((p) => p.status === "fail" && p.outcome !== "recovered");
    await this.#say(
      session,
      summaryLine({
        adw: adwSpec.name,
        adwId: adwRunId,
        adwKey: adwSpec.id,
        status:
          run.finished === "success"
            ? "success"
            : run.finished === "cancelled"
              ? "cancelled"
              : "fail",
        stages: run.phases.length,
        durationMs: Date.now() - Date.parse(run.startedAt),
        tokens: run.tokens,
        cost: run.cost,
        failedStage: failed?.params.name,
        blocked: failed?.outcome === "blocked",
        reason,
      }),
      outputs ? { [FACTORY_OUTPUTS_KEY]: outputs } : undefined,
    );
    if (note) await this.#say(session, note);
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

  #configOptions(record: FactorySessionRecord) {
    return factoryConfigOptions(record.adwId, record.configId, listConfigs(record.workspace));
  }

  #say(session: Session, text: string, meta?: Record<string, unknown>) {
    return this.#notify(session, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: `\n${text}\n` },
      ...(meta ? { _meta: meta } : {}),
    });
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
      session.active.closeOpen("factory process closed");
      session.active.run.finish(false, "factory process closed");
      session.active.run.members.closeAll();
      session.active.lock.release();
      void session.active.run.tracer.close(2000);
      void session.active.run.observability?.close(2000);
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

// A handler for these signals replaces Node's default of exiting, and nothing else ends this process:
// the bridge in front of it keeps its stdin open. Without an explicit exit, every stopped bridge left
// a factory process behind. Wait out the shutdown's own deadlines (the tracer gets 2 s) first.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    agent?.shutdown();
    setTimeout(() => process.exit(0), 2500);
  });
}
