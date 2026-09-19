import { describe, expect, it } from "vitest";
import {
  firstUserRequest,
  parseTranscript,
  type SummaryRow,
  summaryToSessionInfo,
  transcriptToSessionUpdates,
} from "./history.ts";

// Trimmed from a real brain/<id>/.system_generated/logs/transcript.jsonl written by the bridge
const CONVERSATION = "4fddad43-c202-4318-a33e-af61247728d3";
const TRANSCRIPT = [
  {
    step_index: 0,
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    status: "DONE",
    content:
      "<USER_REQUEST>\nRun the shell command `pwd` and tell me its output in one sentence.\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-09-19T18:00:03-03:00.\n</ADDITIONAL_METADATA>",
  },
  {
    step_index: 1,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    tool_calls: [
      { name: "run_command", args: { CommandLine: '"pwd"', Cwd: '"/home/urak/dev/use-acp"' } },
    ],
  },
  {
    step_index: 3,
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    status: "DONE",
    content:
      "<USER_REQUEST>\nThe user approved the actions that were denied (RunCommand). Retry them and continue the task.\n</USER_REQUEST>",
  },
  {
    step_index: 4,
    source: "SYSTEM",
    type: "SYSTEM_MESSAGE",
    status: "DONE",
    content: "The following is a <SYSTEM_MESSAGE> not actually sent by the user.",
  },
  {
    step_index: 5,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    thinking: "I should run pwd again.",
    tool_calls: [{ name: "run_command", args: { CommandLine: '"pwd"' } }],
  },
  {
    step_index: 6,
    source: "MODEL",
    type: "GENERIC",
    status: "DONE",
    content:
      "Created At: 2026-09-19T18:00:11-03:00\nCompleted At: 2026-09-19T18:00:11-03:00\n\nThe command exited with code 0.\nOutput:\n/home/urak/dev/use-acp\r\n\n",
  },
  {
    step_index: 7,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    content: "The output of the `pwd` command is `/home/urak/dev/use-acp`.",
  },
]
  .map((record) => JSON.stringify(record))
  .join("\n");

const ROW: SummaryRow = {
  conversation_id: CONVERSATION,
  title: "",
  preview: "",
  last_modified_time: "2026-09-19 21:00:20.024521266+00:00",
};

describe("transcriptToSessionUpdates", () => {
  const updates = transcriptToSessionUpdates(CONVERSATION, parseTranscript(TRANSCRIPT));

  it("replays the user's messages without agy's metadata or the bridge's retry turns", () => {
    const userTexts = updates.flatMap((u) =>
      u.sessionUpdate === "user_message_chunk" && u.content.type === "text" ? [u.content.text] : [],
    );
    expect(userTexts).toEqual([
      "Run the shell command `pwd` and tell me its output in one sentence.",
    ]);
  });

  it("fails a tool call that never got a result, and completes one that did", () => {
    const toolUpdates = updates.filter((u) => u.sessionUpdate === "tool_call_update");
    expect(toolUpdates).toEqual([
      expect.objectContaining({ toolCallId: `${CONVERSATION}:1:0`, status: "failed" }),
      {
        sessionUpdate: "tool_call_update",
        toolCallId: `${CONVERSATION}:5:0`,
        status: "completed",
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: "The command exited with code 0.\nOutput:\n/home/urak/dev/use-acp",
            },
          },
        ],
      },
    ]);
  });

  it("decodes tool arguments for the title", () => {
    expect(updates.find((u) => u.sessionUpdate === "tool_call")).toMatchObject({
      title: "run_command: pwd",
      kind: "execute",
      rawInput: { CommandLine: "pwd", Cwd: "/home/urak/dev/use-acp" },
    });
  });

  it("keeps the order of thinking, tool calls and the reply", () => {
    expect(updates.map((u) => u.sessionUpdate)).toEqual([
      "user_message_chunk",
      "tool_call",
      "tool_call_update",
      "agent_thought_chunk",
      "tool_call",
      "tool_call_update",
      "agent_message_chunk",
    ]);
  });
});

describe("summaryToSessionInfo", () => {
  const records = parseTranscript(TRANSCRIPT);

  it("titles untitled conversations with the first user request", () => {
    expect(summaryToSessionInfo(ROW, records, "/work")).toEqual({
      sessionId: CONVERSATION,
      cwd: "/work",
      title: "Run the shell command `pwd` and tell me its output in one sentence.",
      updatedAt: "2026-09-19T21:00:20.024Z",
    });
  });

  it("skips agy's placeholder title but keeps a real one", () => {
    const placeholder = { ...ROW, title: "Starting A New Chat", preview: "Starting A New Chat" };
    expect(summaryToSessionInfo(placeholder, records, "/w")?.title).toMatch(/^Run the shell/);
    expect(summaryToSessionInfo({ ...ROW, title: "Run Pwd" }, records, "/w")?.title).toBe(
      "Run Pwd",
    );
  });

  it("drops agy's unknown year-0001 date", () => {
    const row = { ...ROW, last_modified_time: "0001-01-01 00:00:00+00:00" };
    expect(summaryToSessionInfo(row, records, "/w")?.updatedAt).toBeUndefined();
  });

  it("leaves out conversations the user never wrote in", () => {
    expect(summaryToSessionInfo(ROW, undefined, "/w")).toBeUndefined();
    expect(summaryToSessionInfo(ROW, [], "/w")).toBeUndefined();
  });

  it("never takes the bridge's retry turn as the first request", () => {
    expect(firstUserRequest(records.slice(2))).toBeUndefined();
  });
});
