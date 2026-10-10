import type {
  ContentBlock,
  SessionConfigOption,
  SessionUpdate,
  ToolCallContent,
  ToolKind,
} from "@agentclientprotocol/sdk";
import { TIMING_META_KEY } from "../lib/timing-meta.ts";

// Events of `agy -p= --output-format stream-json`, one JSON object per line

export interface AgyUsage {
  input_tokens: number;
  output_tokens: number;
  thinking_tokens?: number;
  cache_read_tokens?: number;
  total_tokens: number;
}

export interface AgyToolInfo {
  name: string;
  parameters?: Record<string, unknown>;
  output?: string;
  error?: { type?: string; message?: string };
}

export interface AgyStep {
  conversation_id: string;
  step_index: number;
  state: string;
  step_type: string;
  text_delta?: string;
  tool_name?: string;
  tool_info?: AgyToolInfo;
  duration_seconds?: number;
  usage?: AgyUsage;
}

export interface AgyDeniedAction {
  action: string;
  display_name: string;
}

export interface AgyResult {
  conversation_id: string;
  status: string;
  response: string;
  error?: string;
  /** The conversation's running total, not this run's: see {@link runUsage} */
  usage?: AgyUsage;
  denied_actions?: AgyDeniedAction[];
  /** How long agy took, including its own overhead around the model calls */
  duration_seconds?: number;
  /** User turns the conversation has taken so far, this one included */
  num_turns?: number;
}

export type AgyEvent =
  | {
      event: "init";
      conversation_id: string;
      init: { model?: string; cwd?: string; permission_mode?: string };
    }
  | { event: "step_update"; step_update: AgyStep }
  | { event: "result"; result: AgyResult }
  | { event: string };

export function parseEvent(line: string): AgyEvent | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === "object" && "event" in value ? (value as AgyEvent) : undefined;
  } catch {
    return undefined;
  }
}

// Session modes, mapped onto agy's permission flags

export const MODES = [
  {
    value: "ask",
    name: "Ask",
    description: "Denied actions ask for approval and the turn is retried once you allow them",
  },
  { value: "accept-edits", name: "Accept edits", description: "File edits run without asking" },
  { value: "plan", name: "Plan", description: "Plan the change without editing files" },
  { value: "bypass", name: "Bypass permissions", description: "Run every tool without asking" },
] as const;

export type Mode = (typeof MODES)[number]["value"];

export function isMode(value: string): value is Mode {
  return MODES.some((m) => m.value === value);
}

export const MODE_CONFIG_ID = "mode";
export const MODEL_CONFIG_ID = "model";

export interface AgyModel {
  id: string;
  name: string;
}

/** Parses `agy models`, which prints one "id<TAB>name" line per model. */
export function parseModels(stdout: string): AgyModel[] {
  return stdout.split("\n").flatMap((line) => {
    const [id, name] = line.trim().split("\t");
    return id && name ? [{ id, name }] : [];
  });
}

export function configOptions(
  mode: Mode,
  models: AgyModel[],
  model: string | undefined,
): SessionConfigOption[] {
  const options: SessionConfigOption[] = [
    {
      id: MODE_CONFIG_ID,
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: mode,
      options: MODES.map((m) => ({ ...m })),
    },
  ];
  if (models.length > 0) {
    options.push({
      id: MODEL_CONFIG_ID,
      name: "Model",
      category: "model",
      type: "select",
      currentValue: model ?? (models[0] as AgyModel).id,
      options: models.map((m) => ({ value: m.id, name: m.name })),
    });
  }
  return options;
}

export interface ProcessOptions {
  workspace: string;
  conversationId?: string;
  model?: string;
  mode: Mode;
  // Set while retrying a turn the user approved denied actions for
  skipPermissions: boolean;
}

export function buildArgs(options: ProcessOptions): string[] {
  const args = [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    // Without it agy runs commands in its scratch directory instead of the workspace
    "--add-dir",
    options.workspace,
  ];
  if (options.conversationId) args.push("--conversation", options.conversationId);
  if (options.model) args.push("--model", options.model);
  if (options.mode === "accept-edits" || options.mode === "plan") args.push("--mode", options.mode);
  if (options.mode === "bypass" || options.skipPermissions) {
    args.push("--dangerously-skip-permissions");
  }
  // "-p" followed by a space would take the next flag as the prompt; stdin carries the turns
  args.push("-p=");
  return args;
}

/** The stdin line for one turn. agy accepts only text blocks, so resources are inlined. */
export function userMessage(prompt: ContentBlock[]): string {
  const text = prompt
    .flatMap((block) => {
      switch (block.type) {
        case "text":
          return [block.text];
        case "resource_link":
          return [`@${block.uri}`];
        case "resource":
          return "text" in block.resource
            ? [`<file uri="${block.resource.uri}">\n${block.resource.text}\n</file>`]
            : [`@${block.resource.uri}`];
        default:
          return [];
      }
    })
    .join("\n\n");
  return userMessageLine(text);
}

export function userMessageLine(text: string): string {
  return JSON.stringify({ event: "user", message: { content: [{ type: "text", text }] } });
}

const TOOL_KINDS: Record<string, ToolKind> = {
  run_command: "execute",
  view_file: "read",
  view_file_outline: "read",
  view_code_item: "read",
  list_dir: "read",
  write_to_file: "edit",
  replace_file_content: "edit",
  multi_replace_file_content: "edit",
  grep_search: "search",
  find_by_name: "search",
  codebase_search: "search",
  search_web: "fetch",
  read_url_content: "fetch",
};

// Parameters worth showing in a tool call's title, most telling first
const TITLE_PARAMS = [
  "CommandLine",
  "AbsolutePath",
  "TargetFile",
  "DirectoryPath",
  "SearchPath",
  "Query",
  "Pattern",
  "Url",
];

const PATH_PARAMS = ["AbsolutePath", "TargetFile", "DirectoryPath", "SearchPath"];

export function toolKind(tool: AgyToolInfo): ToolKind {
  return TOOL_KINDS[tool.name] ?? "other";
}

export function toolCallId(step: AgyStep): string {
  return `${step.conversation_id}:${step.step_index}`;
}

export function toolTitle(tool: AgyToolInfo): string {
  const params = tool.parameters ?? {};
  const key = TITLE_PARAMS.find((k) => typeof params[k] === "string");
  const detail = key ? (params[key] as string) : undefined;
  if (!detail) return tool.name;
  const short = detail.length > 120 ? `${detail.slice(0, 117)}...` : detail;
  return `${tool.name}: ${short}`;
}

function toolLocations(tool: AgyToolInfo) {
  const params = tool.parameters ?? {};
  return PATH_PARAMS.flatMap((k) => {
    const path = params[k];
    return typeof path === "string" && path.startsWith("/") ? [{ path }] : [];
  });
}

/** What each model step of a run used, by step index: a step that reports twice counts once */
export type StepUsages = Map<number, AgyUsage>;

export function noteStepUsage(steps: StepUsages, step: AgyStep): void {
  if (step.usage) steps.set(step.step_index, step.usage);
}

/**
 * What a conversation's running total grew by since `baseline`. A total that fell below it is a
 * conversation that started over, so it counts whole. Undefined without both ends.
 */
export function usageSince(
  total: AgyUsage | undefined,
  baseline: AgyUsage | undefined,
): AgyUsage | undefined {
  if (!total || !baseline) return undefined;
  if (total.input_tokens < baseline.input_tokens || total.total_tokens < baseline.total_tokens) {
    return total;
  }
  return {
    input_tokens: total.input_tokens - baseline.input_tokens,
    output_tokens: Math.max(0, total.output_tokens - baseline.output_tokens),
    thinking_tokens: Math.max(0, (total.thinking_tokens ?? 0) - (baseline.thinking_tokens ?? 0)),
    cache_read_tokens: Math.max(
      0,
      (total.cache_read_tokens ?? 0) - (baseline.cache_read_tokens ?? 0),
    ),
    total_tokens: total.total_tokens - baseline.total_tokens,
  };
}

/**
 * What one run itself used.
 *
 * agy's `result.usage` is the conversation's running total, so returning it as the turn's usage
 * (as the bridge did) made every turn carry all the turns before it. Each model step says what
 * that one call used, and the steps of a run add up to exactly what the total grew by, so they
 * are the run's usage. An agy that reports no step usage falls back to the growth of the total
 * since the last result this bridge saw; with no such result (a conversation resumed after a
 * restart) all that is known is the total, which is returned marked `cumulative`.
 */
export function runUsage(
  steps: StepUsages,
  total: AgyUsage | undefined,
  baseline: AgyUsage | undefined,
): { usage: AgyUsage | undefined; cumulative: boolean; modelCalls: number } {
  let usage: AgyUsage | undefined;
  for (const step of steps.values()) usage = addUsage(usage, step);
  if (usage) return { usage, cumulative: false, modelCalls: steps.size };
  const grown = usageSince(total, baseline);
  if (grown) return { usage: grown, cumulative: false, modelCalls: 0 };
  return { usage: total, cumulative: total !== undefined, modelCalls: 0 };
}

/**
 * Adds a run's usage to what the turn has spent so far.
 *
 * One ACP turn can be several agy runs: a denied action is re-run after the user approves it.
 * Each run's usage (see {@link runUsage}) is its own, so taking the last one — which is what the
 * bridge once returned — silently discarded every earlier attempt's tokens.
 */
export function addUsage(
  total: AgyUsage | undefined,
  next: AgyUsage | undefined,
): AgyUsage | undefined {
  if (!next) return total;
  if (!total) return next;
  return {
    input_tokens: total.input_tokens + next.input_tokens,
    output_tokens: total.output_tokens + next.output_tokens,
    thinking_tokens: (total.thinking_tokens ?? 0) + (next.thinking_tokens ?? 0),
    cache_read_tokens: (total.cache_read_tokens ?? 0) + (next.cache_read_tokens ?? 0),
    total_tokens: total.total_tokens + next.total_tokens,
  };
}

/** agy reports seconds as a float; ACP updates carry it as whole milliseconds in `_meta`. */
export function stepTiming(step: AgyStep): { _meta?: Record<string, unknown> } {
  const seconds = step.duration_seconds;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return {};
  return { _meta: { [TIMING_META_KEY]: { durationMs: Math.round(seconds * 1000) } } };
}

function textContent(text: string): ToolCallContent[] {
  return [{ type: "content", content: { type: "text", text } }];
}

/**
 * Maps one agy step to ACP session updates. `known` holds the tool calls already
 * announced, so a tool that is only ever reported as finished still gets a tool_call.
 */
export function stepToSessionUpdates(step: AgyStep, known: Set<string>): SessionUpdate[] {
  if (step.step_type === "user_input" || step.step_type === "system_message") return [];

  if (step.step_type === "tool" || step.tool_info) {
    const tool = step.tool_info ?? { name: step.tool_name ?? "tool" };
    const id = toolCallId(step);
    const updates: SessionUpdate[] = [];
    if (!known.has(id)) {
      known.add(id);
      updates.push({
        sessionUpdate: "tool_call",
        toolCallId: id,
        title: toolTitle(tool),
        kind: toolKind(tool),
        status: "in_progress",
        rawInput: tool.parameters,
        locations: toolLocations(tool),
      });
    }
    if (step.state !== "ACTIVE") {
      const failed = tool.error !== undefined || step.state === "ERROR";
      const output = tool.output?.replaceAll("\r\n", "\n").trimEnd();
      const message = tool.error?.message;
      const text = [output, message && `Error: ${message}`].filter(Boolean).join("\n");
      updates.push({
        sessionUpdate: "tool_call_update",
        toolCallId: id,
        status: failed ? "failed" : "completed",
        content: text ? textContent(text) : undefined,
        rawOutput: tool.output === undefined ? undefined : { output: tool.output },
        // agy times every step it finishes; without this the number is parsed and dropped
        ...stepTiming(step),
      });
    }
    return updates;
  }

  if (step.text_delta) {
    return [
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: step.text_delta } },
    ];
  }
  return [];
}

/** True for tool steps that finished without output: what a denied action looks like. */
export function finishedWithoutOutput(step: AgyStep): boolean {
  return (
    step.step_type === "tool" &&
    step.state === "DONE" &&
    step.tool_info?.output === undefined &&
    step.tool_info?.error === undefined
  );
}

// Also how session/load recognizes these turns and leaves them out of the replay
export const APPROVAL_MESSAGE_PREFIX = "The user approved the actions that were denied";

export function approvalMessage(denied: AgyDeniedAction[]): string {
  const names = denied.map((d) => d.display_name || d.action).join(", ");
  return `${APPROVAL_MESSAGE_PREFIX} (${names}). Retry them and continue the task.`;
}

// Google's side had no room for the model just then: agy's own text for it reads
// "Our servers are experiencing high traffic… (UNAVAILABLE (code 503): No capacity available…)"
const BUSY_ERROR = /\b503\b|UNAVAILABLE|no capacity|high traffic|overloaded/i;

/**
 * Whether a failed turn failed because the model was busy, not because anything is wrong. Check
 * it before {@link isAuthError}, whose pattern matches "token" and so takes quota texts for it.
 */
export function isBusyError(message: string | undefined): boolean {
  return message !== undefined && BUSY_ERROR.test(message);
}

/** What to tell the user when the model is busy: nothing to fix, only to wait or switch. */
export function busyMessage(modelName: string | undefined): string {
  return `Antigravity: ${modelName ?? "the model"} is busy right now. Try again in a minute, or pick another model.`;
}

const AUTH_ERROR = /auth|sign.?in|log.?in|credential|token/i;

export function isAuthError(message: string | undefined): boolean {
  return message !== undefined && AUTH_ERROR.test(message);
}
