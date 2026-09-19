import { describe, expect, it } from "vitest";
import {
  type AgyStep,
  buildArgs,
  configOptions,
  finishedWithoutOutput,
  isAuthError,
  parseEvent,
  parseModels,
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
