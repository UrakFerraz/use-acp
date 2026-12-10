/**
 * ACP agent that drives the Antigravity CLI (`agy`) through its headless stream-json mode,
 * so the demo can use Antigravity with the CLI's own sign-in.
 *
 *   node demo/hub/cli.ts --port 3007 -- node demo/agy-acp/index.ts --workspace $PWD
 *
 * Headless agy can't ask for permission: it skips any action its rules don't allow and
 * reports it when the turn ends. In "ask" mode the bridge then asks the client, and if the
 * user allows it, retries the turn once with permissions skipped.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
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
  PROTOCOL_VERSION,
  type PromptRequest,
  type PromptResponse,
  RequestError,
  type SetSessionConfigOptionRequest,
  type SetSessionConfigOptionResponse,
  type ToolKind,
} from "@agentclientprotocol/sdk";
import { sessionFolder } from "../lib/workspace-path.ts";
import { AgyProcess, listModels } from "./agy-process.ts";
import { listConversations, readTranscript, transcriptToSessionUpdates } from "./history.ts";
import {
  type AgyDeniedAction,
  type AgyModel,
  type AgyResult,
  type AgyUsage,
  addUsage,
  approvalMessage,
  busyMessage,
  configOptions,
  finishedWithoutOutput,
  isAuthError,
  isBusyError,
  isMode,
  MODE_CONFIG_ID,
  MODEL_CONFIG_ID,
  type Mode,
  noteStepUsage,
  parseModels,
  runUsage,
  type StepUsages,
  stepToSessionUpdates,
  toolCallId,
  toolKind,
  toolTitle,
  userMessage,
  userMessageLine,
} from "./protocol.ts";

interface Turn {
  cancelled: boolean;
  // Ends the running turn as cancelled
  cancel: () => void;
}

interface Session {
  // The agy conversation id, so the session can be listed and loaded again after a reconnect
  id: string;
  workspace: string;
  mode: Mode;
  // The model the user picked; agy's default until then
  model: string | undefined;
  conversationId: string | undefined;
  process: AgyProcess | undefined;
  // Resolves once a process that is shutting down has exited
  closing: Promise<unknown> | undefined;
  allowForSession: boolean;
  turn: Turn | undefined;
  // The conversation's running total as agy last reported it, to tell what a run added
  lastTotal: AgyUsage | undefined;
}

interface DeniedToolCall {
  id: string;
  title: string;
  kind: ToolKind;
}

type TurnOutcome =
  | {
      result: AgyResult;
      deniedToolCalls: DeniedToolCall[];
      // What this run itself used, and how many model calls that took
      usage: AgyUsage | undefined;
      modelCalls: number;
      // The usage is the conversation's total: nothing said what this run added
      cumulative: boolean;
    }
  | { result: "cancelled"; deniedToolCalls: [] };

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

// The model name agy's own settings pick, matched to its id
function settingsModelId(models: AgyModel[]): string | undefined {
  try {
    const path = join(homedir(), ".gemini", "antigravity-cli", "settings.json");
    const { model } = JSON.parse(readFileSync(path, "utf8")) as { model?: string };
    return models.find((m) => m.name === model || m.id === model)?.id;
  } catch {
    return undefined;
  }
}

class AgyAgent implements Agent {
  #connection: AgentSideConnection;
  #sessions = new Map<string, Session>();
  #workspace = argValue("--workspace");
  #models: Promise<AgyModel[]> = listModels().then(parseModels);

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
      agentInfo: { name: "agy-acp", title: "Antigravity", version: "0.1.0" },
      authMethods: [],
    };
  }

  async authenticate(): Promise<void> {}

  async newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
    const session = this.#createSession(params.cwd, undefined);
    // Start agy now: its init event names the conversation, and a missing CLI or login
    // fails here rather than on the first prompt
    await this.#ensureProcess(session, false);
    session.id = session.conversationId as string;
    this.#sessions.set(session.id, session);
    return { sessionId: session.id, configOptions: await this.#configOptions(session) };
  }

  async listSessions(params: ListSessionsRequest): Promise<ListSessionsResponse> {
    // Listing only filters, so a folder that has gone away just has no sessions rather than failing
    const folder = params.cwd ? resolve(params.cwd) : resolve(this.#workspace ?? process.cwd());
    return { sessions: await listConversations(folder) };
  }

  async loadSession(params: LoadSessionRequest): Promise<LoadSessionResponse> {
    const records = readTranscript(params.sessionId);
    if (!records) throw RequestError.resourceNotFound(params.sessionId);
    // agy resumes the conversation (--conversation) when the next prompt starts it
    const session =
      this.#sessions.get(params.sessionId) ?? this.#createSession(params.cwd, params.sessionId);
    this.#sessions.set(session.id, session);
    for (const update of transcriptToSessionUpdates(params.sessionId, records)) {
      await this.#notify(session, update);
    }
    return { configOptions: await this.#configOptions(session) };
  }

  async setSessionConfigOption(
    params: SetSessionConfigOptionRequest,
  ): Promise<SetSessionConfigOptionResponse> {
    const session = this.#session(params.sessionId);
    const value = params.value;
    if (typeof value !== "string") throw RequestError.invalidParams(params);
    if (params.configId === MODE_CONFIG_ID && isMode(value)) {
      session.mode = value;
    } else if (params.configId === MODEL_CONFIG_ID) {
      const models = await this.#models;
      if (models.length > 0 && !models.some((m) => m.id === value)) {
        throw RequestError.invalidParams(params, `Unknown model ${value}`);
      }
      session.model = value;
    } else {
      throw RequestError.invalidParams(params);
    }
    // The process restarts with the new flags before the next prompt
    return { configOptions: await this.#configOptions(session) };
  }

  async prompt(params: PromptRequest): Promise<PromptResponse> {
    const session = this.#session(params.sessionId);
    if (session.turn) throw RequestError.invalidRequest(undefined, "A prompt is already running");

    let outcome = await this.#runTurn(session, userMessage(params.prompt), false);
    // One ACP turn can span several agy runs when an action is denied and then approved.
    // Each run's usage is its own, so they are summed rather than overwritten.
    let usage = outcome.result === "cancelled" ? undefined : outcome.usage;
    let runs = 1;
    let modelTurns = outcome.result === "cancelled" ? 0 : outcome.modelCalls;
    let cumulative = outcome.result !== "cancelled" && outcome.cumulative;
    while (outcome.result !== "cancelled" && outcome.result.denied_actions?.length) {
      const denied = outcome.result.denied_actions;
      // Plan mode denies edits on purpose, and nothing is denied once permissions are skipped
      if (session.mode === "plan" || session.mode === "bypass" || session.allowForSession) break;
      const decision = await this.#askApproval(session, denied, outcome.deniedToolCalls);
      if (decision === "cancelled") return { stopReason: "cancelled" };
      if (decision === "reject") {
        const names = denied.map((d) => d.display_name || d.action).join(", ");
        await this.#notify(session, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `\n\nSkipped actions that need permission: ${names}.` },
        });
        break;
      }
      if (decision === "allow_always") session.allowForSession = true;
      outcome = await this.#runTurn(session, userMessageLine(approvalMessage(denied)), true);
      runs += 1;
      if (outcome.result !== "cancelled") {
        usage = addUsage(usage, outcome.usage);
        modelTurns += outcome.modelCalls;
        cumulative ||= outcome.cumulative;
      }
    }

    const { result } = outcome;
    if (result === "cancelled") return { stopReason: "cancelled" };
    if (result.status !== "SUCCESS") {
      const message = result.error || `agy ended the turn with status ${result.status}`;
      console.error(`[agy-acp] turn failed: ${message}`);
      // The reason is the error's message, not its data: the page shows the message as the toast
      // and records it as the turn's error, where a generic "Internal error" says nothing
      if (isBusyError(message)) {
        throw new RequestError(-32603, busyMessage(await this.#modelName(session)));
      }
      if (isAuthError(message)) {
        throw RequestError.authRequired(
          { message },
          // A server has no browser to sign in with: there agy runs on a Gemini API key
          process.env.GEMINI_API_KEY
            ? 'Antigravity refused the Gemini API key: check GEMINI_API_KEY, and modelProvider "gemini" in ~/.gemini/antigravity-cli/settings.json'
            : 'Sign in to Antigravity by running `agy` in a terminal, or set GEMINI_API_KEY with modelProvider "gemini" in ~/.gemini/antigravity-cli/settings.json',
        );
      }
      throw new RequestError(-32603, message);
    }
    return {
      stopReason: "end_turn",
      usage: usage && {
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        thoughtTokens: usage.thinking_tokens,
        cachedReadTokens: usage.cache_read_tokens,
        totalTokens: usage.total_tokens,
      },
      // agy does not report a context window, so there is no honest usage_update to send.
      // These say how much work the turn really was, which retries otherwise hide.
      _meta: {
        "use-acp/agy": {
          runs,
          modelTurns,
          durationSeconds: result.duration_seconds,
          // Said only when true: the usage above is the whole conversation's, not this turn's
          ...(cumulative ? { usageScope: "session_cumulative" } : {}),
        },
      },
    };
  }

  async cancel(params: CancelNotification): Promise<void> {
    const session = this.#sessions.get(params.sessionId);
    session?.turn?.cancel();
  }

  /**
   * Where a session runs: the `cwd` the client sent, which must be an existing folder. The
   * `--workspace` flag is only the default for a client that sends none.
   */
  #workspaceFor(cwd: string): string {
    try {
      return sessionFolder(cwd, this.#workspace);
    } catch (error) {
      throw RequestError.invalidParams({ cwd }, (error as Error).message);
    }
  }

  #createSession(cwd: string, conversationId: string | undefined): Session {
    return {
      id: conversationId ?? "",
      workspace: this.#workspaceFor(cwd),
      mode: "ask",
      model: undefined,
      conversationId,
      process: undefined,
      closing: undefined,
      allowForSession: false,
      turn: undefined,
      lastTotal: undefined,
    };
  }

  #session(sessionId: string): Session {
    const session = this.#sessions.get(sessionId);
    if (!session) throw RequestError.resourceNotFound(sessionId);
    return session;
  }

  // The model the session runs on: the one picked, else the process's, else agy's own setting
  #modelId(session: Session, models: AgyModel[]): string | undefined {
    return session.model ?? session.process?.model ?? settingsModelId(models);
  }

  async #configOptions(session: Session) {
    const models = await this.#models;
    return configOptions(session.mode, models, this.#modelId(session, models));
  }

  /** The session's model as agy names it, e.g. "GPT-OSS 120B (Medium)" */
  async #modelName(session: Session): Promise<string | undefined> {
    const models = await this.#models;
    const id = this.#modelId(session, models);
    return models.find((m) => m.id === id)?.name ?? id;
  }

  #notify(session: Session, update: Parameters<AgentSideConnection["sessionUpdate"]>[0]["update"]) {
    return this.#connection.sessionUpdate({ sessionId: session.id, update });
  }

  /** Returns a process started with the session's current flags, restarting it if they changed. */
  async #ensureProcess(session: Session, skipOnce: boolean): Promise<AgyProcess> {
    const wanted = {
      workspace: session.workspace,
      conversationId: session.conversationId,
      model: session.model,
      mode: session.mode,
      skipPermissions: session.allowForSession || skipOnce,
    };
    const current = session.process;
    if (
      current &&
      current.options.model === wanted.model &&
      current.options.mode === wanted.mode &&
      current.options.skipPermissions === wanted.skipPermissions
    ) {
      return current;
    }
    if (current) this.#stopProcess(session, current, false);
    // Two processes must not write the same conversation
    await session.closing;

    const child = new AgyProcess(wanted);
    session.process = child;
    void child.exited.then(() => {
      if (session.process === child) session.process = undefined;
    });
    try {
      session.conversationId = await child.conversationId;
    } catch (error) {
      throw RequestError.internalError(
        { message: error instanceof Error ? error.message : String(error) },
        "Could not start the Antigravity CLI. Is `agy` installed and on PATH?",
      );
    }
    return child;
  }

  #stopProcess(session: Session, child: AgyProcess, interrupt: boolean) {
    if (session.process === child) session.process = undefined;
    if (interrupt) child.interrupt();
    session.closing = child.close();
  }

  async #runTurn(session: Session, line: string, skipOnce: boolean): Promise<TurnOutcome> {
    let cancel = () => {};
    const cancelled = new Promise<"cancelled">((resolve) => {
      cancel = () => resolve("cancelled");
    });
    const turn: Turn = {
      cancelled: false,
      cancel: () => {
        turn.cancelled = true;
        cancel();
      },
    };
    session.turn = turn;
    try {
      const child = await this.#ensureProcess(session, skipOnce);
      if (turn.cancelled) return { result: "cancelled", deniedToolCalls: [] };

      const known = new Set<string>();
      const stepUsages: StepUsages = new Map();
      const deniedToolCalls: DeniedToolCall[] = [];
      // Keep updates in order, and flush them before the prompt returns
      let updates = Promise.resolve();
      const finished = new Promise<AgyResult>((resolveResult, rejectResult) => {
        child.onEvent = (event) => {
          if (event.event === "step_update" && "step_update" in event) {
            const step = event.step_update;
            noteStepUsage(stepUsages, step);
            for (const update of stepToSessionUpdates(step, known)) {
              updates = updates.then(() => this.#notify(session, update));
            }
            if (finishedWithoutOutput(step) && step.tool_info) {
              deniedToolCalls.push({
                id: toolCallId(step),
                title: toolTitle(step.tool_info),
                kind: toolKind(step.tool_info),
              });
            }
          } else if (event.event === "result" && "result" in event) {
            resolveResult(event.result);
          }
        };
        void child.exited.then((code) =>
          rejectResult(new RequestError(-32603, `agy exited with code ${code} mid-turn`)),
        );
      });
      // After a cancel nothing awaits it, and agy's exit would reject it unhandled
      finished.catch(() => {});
      child.send(line);

      const result = await Promise.race([finished, cancelled]);
      child.onEvent = undefined;
      if (result === "cancelled") {
        // stream-json has no cancel message: stop agy, and resume the conversation next prompt
        this.#stopProcess(session, child, true);
        await updates;
        return { result: "cancelled", deniedToolCalls: [] };
      }
      await updates;
      const spent = runUsage(stepUsages, result.usage, session.lastTotal);
      session.lastTotal = result.usage ?? session.lastTotal;
      return {
        result,
        deniedToolCalls: result.denied_actions?.length ? deniedToolCalls : [],
        ...spent,
      };
    } finally {
      session.turn = undefined;
    }
  }

  async #askApproval(
    session: Session,
    denied: AgyDeniedAction[],
    deniedToolCalls: DeniedToolCall[],
  ): Promise<"allow_once" | "allow_always" | "reject" | "cancelled"> {
    const names = denied.map((d) => d.display_name || d.action).join(", ");
    for (const call of deniedToolCalls) {
      await this.#notify(session, {
        sessionUpdate: "tool_call_update",
        toolCallId: call.id,
        status: "failed",
        content: [{ type: "content", content: { type: "text", text: "Denied: needs permission" } }],
      });
    }
    const last = deniedToolCalls.at(-1);
    const response = await this.#connection.requestPermission({
      sessionId: session.id,
      toolCall: {
        toolCallId: last?.id ?? `${session.conversationId}:denied:${Date.now()}`,
        title: last ? `${last.title} (${names})` : `Antigravity needs permission: ${names}`,
        kind: last?.kind ?? "other",
        status: "pending",
      },
      options: [
        { optionId: "allow_once", name: "Allow and retry", kind: "allow_once" },
        { optionId: "allow_always", name: "Allow for this session", kind: "allow_always" },
        { optionId: "reject", name: "Skip", kind: "reject_once" },
      ],
    });
    if (response.outcome.outcome === "cancelled") return "cancelled";
    const { optionId } = response.outcome;
    return optionId === "allow_once" || optionId === "allow_always" ? optionId : "reject";
  }

  /** Stops every agy process once the client disconnects. */
  shutdown() {
    for (const session of this.#sessions.values()) {
      session.turn?.cancel();
      if (session.process) this.#stopProcess(session, session.process, false);
    }
  }
}

const input = Writable.toWeb(process.stdout);
const output = Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;
let agent: AgyAgent | undefined;
const connection = new AgentSideConnection(
  (conn) => {
    agent = new AgyAgent(conn);
    return agent;
  },
  ndJsonStream(input, output),
);
void connection.closed.then(() => agent?.shutdown());
