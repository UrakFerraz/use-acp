import { describe, expect, it } from "vitest";
import { TIMING_META_KEY, timingMeta } from "../lib/timing-meta.ts";
import {
  type AgyStep,
  addUsage,
  buildArgs,
  busyMessage,
  configOptions,
  finishedWithoutOutput,
  isAuthError,
  isBusyError,
  parseEvent,
  parseModels,
  stepTiming,
  stepToSessionUpdates,
  userMessage,
} from "./protocol.ts";

// Lines captured from `agy -p= --input-format stream-json --output-format stream-json`
const CONVERSATION = "a1d4a777-6f14-4367-91f8-2adfc02503c6";

function step(line: string): AgyStep {
  const event = parseEvent(line);
  if (!event || !("step_update" in event)) throw new Error("not a step_update");
  return event.step_update;
}

const TEXT_DELTA = `{"event":"step_update","step_update":{"conversation_id":"${CONVERSATION}","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hello! It is great to meet you today."}}`;
const TOOL_ACTIVE = `{"event":"step_update","step_update":{"conversation_id":"${CONVERSATION}","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"ls -la demo/lib"}}}}`;
const TOOL_DONE = `{"event":"step_update","step_update":{"conversation_id":"${CONVERSATION}","step_index":2,"state":"DONE","step_type":"tool","tool_name":"run_command","duration_seconds":0.02,"tool_info":{"name":"run_command","parameters":{"CommandLine":"ls -la demo/lib"},"output":"agents.ts\\r\\nutils.ts\\r\\n"}}}`;
const TOOL_DENIED = `{"event":"step_update","step_update":{"conversation_id":"${CONVERSATION}","step_index":2,"state":"DONE","step_type":"tool","tool_name":"run_command","duration_seconds":0.07,"tool_info":{"name":"run_command","parameters":{"CommandLine":"ls -la demo/lib"}}}}`;
const TOOL_ERROR = `{"event":"step_update","step_update":{"conversation_id":"${CONVERSATION}","step_index":8,"state":"DONE","step_type":"tool","tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"find /home -name demo"},"output":"/home/demo\\r\\n","error":{"type":"TOOL_ERROR","message":"context canceled"}}}}`;
const RESULT_DENIED = `{"event":"result","result":{"conversation_id":"${CONVERSATION}","status":"SUCCESS","response":"","duration_seconds":1.48,"num_turns":1,"usage":{"input_tokens":18082,"output_tokens":83,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":18165},"denied_actions":[{"action":"command","display_name":"RunCommand"}]}}`;

describe("parseEvent", () => {
  it("parses results with denied actions", () => {
    const event = parseEvent(RESULT_DENIED);
    expect(event && "result" in event && event.result.denied_actions).toEqual([
      { action: "command", display_name: "RunCommand" },
    ]);
  });

  it("ignores lines that are not events", () => {
    expect(parseEvent("error: something")).toBeUndefined();
    expect(parseEvent('{"no":"event"}')).toBeUndefined();
  });
});

describe("stepToSessionUpdates", () => {
  it("streams response text as message chunks", () => {
    expect(stepToSessionUpdates(step(TEXT_DELTA), new Set())).toEqual([
      {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Hello! It is great to meet you today." },
      },
    ]);
  });

  it("announces a tool call once and completes it with its output", () => {
    const known = new Set<string>();
    expect(stepToSessionUpdates(step(TOOL_ACTIVE), known)).toEqual([
      {
        sessionUpdate: "tool_call",
        toolCallId: `${CONVERSATION}:2`,
        title: "run_command: ls -la demo/lib",
        kind: "execute",
        status: "in_progress",
        rawInput: { CommandLine: "ls -la demo/lib" },
        locations: [],
      },
    ]);
    expect(stepToSessionUpdates(step(TOOL_DONE), known)).toEqual([
      {
        sessionUpdate: "tool_call_update",
        toolCallId: `${CONVERSATION}:2`,
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "agents.ts\nutils.ts" } }],
        rawOutput: { output: "agents.ts\r\nutils.ts\r\n" },
        // the fixture always carried duration_seconds: 0.02; it used to be dropped
        _meta: { [TIMING_META_KEY]: { durationMs: 20 } },
      },
    ]);
  });

  it("announces a tool first reported as finished, and fails it on error", () => {
    const updates = stepToSessionUpdates(step(TOOL_ERROR), new Set());
    expect(updates.map((u) => u.sessionUpdate)).toEqual(["tool_call", "tool_call_update"]);
    expect(updates[1]).toMatchObject({
      status: "failed",
      content: [{ content: { type: "text", text: "/home/demo\nError: context canceled" } }],
    });
  });

  it("skips user input and system steps", () => {
    const userInput = `{"event":"step_update","step_update":{"conversation_id":"${CONVERSATION}","step_index":0,"state":"DONE","step_type":"user_input"}}`;
    expect(stepToSessionUpdates(step(userInput), new Set())).toEqual([]);
  });
});

describe("finishedWithoutOutput", () => {
  it("spots tool steps that were denied", () => {
    expect(finishedWithoutOutput(step(TOOL_DENIED))).toBe(true);
    expect(finishedWithoutOutput(step(TOOL_DONE))).toBe(false);
    expect(finishedWithoutOutput(step(TOOL_ACTIVE))).toBe(false);
  });
});

describe("parseModels", () => {
  it("reads id and name from each line", () => {
    const stdout =
      "gemini-3.1-pro-high\tGemini 3.1 Pro (High)\ngemini-3.1-pro-low\tGemini 3.1 Pro (Low)\n";
    expect(parseModels(stdout)).toEqual([
      { id: "gemini-3.1-pro-high", name: "Gemini 3.1 Pro (High)" },
      { id: "gemini-3.1-pro-low", name: "Gemini 3.1 Pro (Low)" },
    ]);
  });
});

describe("configOptions", () => {
  it("offers the modes and models, defaulting to the first model", () => {
    const [mode, model] = configOptions("ask", [{ id: "m-high", name: "M (High)" }], undefined);
    expect(mode).toMatchObject({ id: "mode", category: "mode", currentValue: "ask" });
    expect(model).toMatchObject({ id: "model", category: "model", currentValue: "m-high" });
  });

  it("leaves out the model option when agy lists no models", () => {
    expect(configOptions("plan", [], undefined)).toHaveLength(1);
  });
});

describe("buildArgs", () => {
  const base = { workspace: "/work", mode: "ask" as const, skipPermissions: false };

  it("adds the workspace and ends with an empty print prompt", () => {
    expect(buildArgs(base)).toEqual([
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--add-dir",
      "/work",
      "-p=",
    ]);
  });

  it("resumes the conversation with the chosen model and mode", () => {
    const args = buildArgs({ ...base, conversationId: "c1", model: "m", mode: "accept-edits" });
    expect(args).toEqual(expect.arrayContaining(["--conversation", "c1", "--model", "m"]));
    expect(args.join(" ")).toContain("--mode accept-edits");
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("skips permissions in bypass mode and for an approved retry", () => {
    expect(buildArgs({ ...base, mode: "bypass" })).toContain("--dangerously-skip-permissions");
    expect(buildArgs({ ...base, skipPermissions: true })).toContain(
      "--dangerously-skip-permissions",
    );
  });
});

describe("userMessage", () => {
  it("joins text and resources into one text block", () => {
    const line = userMessage([
      { type: "text", text: "Explain" },
      { type: "resource_link", uri: "file:///work/a.ts", name: "a.ts" },
    ]);
    expect(JSON.parse(line)).toEqual({
      event: "user",
      message: { content: [{ type: "text", text: "Explain\n\n@file:///work/a.ts" }] },
    });
  });
});

describe("isAuthError", () => {
  it("matches sign-in failures", () => {
    expect(isAuthError("Print mode: not authenticated")).toBe(true);
    expect(isAuthError("model quota exceeded")).toBe(false);
  });
});

describe("isBusyError", () => {
  const logged =
    "Our servers are experiencing high traffic right now, please try again in a minute. (UNAVAILABLE (code 503): No capacity available for model gpt-oss-120b-medium on the server)";

  it("matches a model with no capacity, as agy reports it", () => {
    expect(isBusyError(logged)).toBe(true);
    expect(isBusyError("503 Service Unavailable")).toBe(true);
    expect(isBusyError("UNAVAILABLE")).toBe(true);
    expect(isBusyError("The model is overloaded")).toBe(true);
  });

  it("leaves sign-in and ordinary failures alone", () => {
    expect(isBusyError("Print mode: not authenticated")).toBe(false);
    expect(isBusyError("agy exited with code 1 mid-turn")).toBe(false);
    expect(isBusyError(undefined)).toBe(false);
  });

  it("is checked first: a busy text that mentions tokens is not a sign-in failure", () => {
    const busy = "UNAVAILABLE (code 503): no capacity for 120000 tokens per minute";
    expect(isAuthError(busy)).toBe(true);
    expect(isBusyError(busy)).toBe(true);
  });
});

describe("busyMessage", () => {
  it("names the model, or says the model when unknown", () => {
    expect(busyMessage("GPT-OSS 120B (Medium)")).toBe(
      "Antigravity: GPT-OSS 120B (Medium) is busy right now. Try again in a minute, or pick another model.",
    );
    expect(busyMessage(undefined)).toContain("Antigravity: the model is busy");
  });
});

describe("addUsage", () => {
  const usage = (input: number, output: number, total: number, over = {}) => ({
    input_tokens: input,
    output_tokens: output,
    total_tokens: total,
    ...over,
  });

  it("sums the runs of one turn, so an approved retry is not forgotten", () => {
    // a denied action makes the bridge run agy twice for a single ACP turn
    const summed = addUsage(
      usage(100, 10, 110, { thinking_tokens: 5, cache_read_tokens: 1 }),
      usage(200, 20, 220, { thinking_tokens: 7 }),
    );
    expect(summed).toEqual({
      input_tokens: 300,
      output_tokens: 30,
      thinking_tokens: 12,
      cache_read_tokens: 1,
      total_tokens: 330,
    });
  });

  it("takes whichever side is present when only one reported", () => {
    const only = usage(1, 2, 3);
    expect(addUsage(undefined, only)).toBe(only);
    expect(addUsage(only, undefined)).toBe(only);
    expect(addUsage(undefined, undefined)).toBeUndefined();
  });
});

describe("stepTiming", () => {
  const step = (over: Partial<AgyStep>): AgyStep => ({
    conversation_id: "c",
    step_index: 1,
    state: "DONE",
    step_type: "tool",
    ...over,
  });

  it("carries agy's duration as whole milliseconds under the shared meta key", () => {
    // 2.136106852 is a real value from an agy run
    expect(stepTiming(step({ duration_seconds: 2.136106852 }))).toEqual({
      _meta: { [TIMING_META_KEY]: { durationMs: 2136 } },
    });
  });

  it("adds nothing when agy reported no duration", () => {
    expect(stepTiming(step({}))).toEqual({});
    expect(stepTiming(step({ duration_seconds: -1 }))).toEqual({});
    expect(stepTiming(step({ duration_seconds: Number.NaN }))).toEqual({});
  });

  it("puts the duration on the tool call update a finished step produces", () => {
    const updates = stepToSessionUpdates(
      step({ tool_info: { name: "run_command", output: "done" }, duration_seconds: 0.5 }),
      new Set(),
    );
    const finished = updates.find((u) => u.sessionUpdate === "tool_call_update");
    expect(timingMeta(finished as { _meta?: Record<string, unknown> })).toBe(500);
  });
});
