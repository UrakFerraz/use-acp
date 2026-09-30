import type { Usage } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import {
  addTally,
  EMPTY_TALLY,
  TurnUsage,
  tallyFromLLMResult,
  tallyFromTokenUsage,
  tallyFromUsage,
  tallyFromUsageMetadata,
  toAcpUsage,
} from "./turn-usage.ts";

describe("tallyFromUsageMetadata", () => {
  it("reads LangChain's snake_case shape, details and all", () => {
    expect(
      tallyFromUsageMetadata({
        input_tokens: 8,
        output_tokens: 304,
        total_tokens: 312,
        input_token_details: { cache_read: 4, cache_creation: 6 },
        output_token_details: { reasoning: 256 },
      }),
    ).toEqual({
      inputTokens: 8,
      outputTokens: 304,
      thoughtTokens: 256,
      cachedReadTokens: 4,
      cachedWriteTokens: 6,
      totalTokens: 312,
    });
  });

  it("derives a missing total from the parts", () => {
    expect(tallyFromUsageMetadata({ input_tokens: 10, output_tokens: 5 })?.totalTokens).toBe(15);
  });

  it("is null when there is nothing to report", () => {
    expect(tallyFromUsageMetadata(undefined)).toBeNull();
    expect(tallyFromUsageMetadata({})).toBeNull();
    expect(
      tallyFromUsageMetadata({ input_tokens: 0, output_tokens: 0, total_tokens: 0 }),
    ).toBeNull();
  });
});

describe("tallyFromTokenUsage", () => {
  it("reads the OpenAI-compatible fallback shape", () => {
    expect(
      tallyFromTokenUsage({ promptTokens: 100, completionTokens: 20, totalTokens: 120 }),
    ).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      thoughtTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      totalTokens: 120,
    });
  });
});

describe("tallyFromLLMResult", () => {
  it("prefers usage_metadata on the generation's message", () => {
    const tally = tallyFromLLMResult({
      generations: [[{ message: { usage_metadata: { input_tokens: 7, output_tokens: 3 } } }]],
      llmOutput: { tokenUsage: { promptTokens: 999, completionTokens: 999 } },
    });
    expect(tally).toMatchObject({ inputTokens: 7, outputTokens: 3 });
  });

  it("falls back to llmOutput.tokenUsage when the gateway sends no usage_metadata", () => {
    const tally = tallyFromLLMResult({
      generations: [[{ text: "hi" }]],
      llmOutput: { tokenUsage: { promptTokens: 11, completionTokens: 2, totalTokens: 13 } },
    });
    expect(tally).toMatchObject({ inputTokens: 11, totalTokens: 13 });
  });

  it("is null when the model reported nothing at all", () => {
    expect(tallyFromLLMResult({ generations: [[{ text: "hi" }]] })).toBeNull();
    expect(tallyFromLLMResult(undefined)).toBeNull();
  });
});

describe("tallyFromUsage", () => {
  it("reads a teammate's ACP usage", () => {
    const usage: Usage = {
      totalTokens: 330,
      inputTokens: 300,
      outputTokens: 30,
      thoughtTokens: 5,
      cachedReadTokens: 2,
      cachedWriteTokens: 9,
    };
    expect(tallyFromUsage(usage)).toEqual({
      inputTokens: 300,
      outputTokens: 30,
      thoughtTokens: 5,
      cachedReadTokens: 2,
      cachedWriteTokens: 9,
      totalTokens: 330,
    });
  });

  it("is null for a teammate whose agent reports nothing", () => {
    // opencode
    expect(tallyFromUsage(undefined)).toBeNull();
  });
});

describe("TurnUsage", () => {
  const acp = (input: number, output: number, total: number): Usage => ({
    totalTokens: total,
    inputTokens: input,
    outputTokens: output,
  });

  it("sums the supervisor and every teammate", () => {
    const turn = new TurnUsage();
    turn.addSupervisor(tallyFromUsageMetadata({ input_tokens: 100, output_tokens: 10 }));
    turn.addSupervisor(tallyFromUsageMetadata({ input_tokens: 200, output_tokens: 20 }));
    turn.addMember("claude", tallyFromUsage(acp(1000, 100, 1100)));
    turn.addMember("agy", tallyFromUsage(acp(500, 50, 550)));

    expect(turn.total).toMatchObject({ inputTokens: 1800, outputTokens: 180, totalTokens: 1980 });
    expect(turn.reported).toBe(true);
  });

  it("keeps each teammate's own spend for the breakdown", () => {
    const turn = new TurnUsage();
    turn.addSupervisor(tallyFromUsageMetadata({ input_tokens: 10, output_tokens: 1 }));
    turn.addMember("claude", tallyFromUsage(acp(20, 2, 22)));
    turn.addMember("claude", tallyFromUsage(acp(30, 3, 33)));

    const { supervisor, members } = turn.breakdown;
    expect(supervisor.totalTokens).toBe(11);
    expect(members.claude?.totalTokens).toBe(55);
    expect(members.agy).toBeUndefined();
  });

  it("sums cache writes, and keeps what the member last said about its session", () => {
    const turn = new TurnUsage();
    const withWrites = (writes: number): Usage => ({
      ...acp(10, 1, 11),
      cachedWriteTokens: writes,
    });
    turn.addMember("claude", tallyFromUsage(withWrites(4)), {
      sessionId: "m-1",
      model: "sonnet",
      context: { used: 100, size: 1000 },
      cost: { amount: 0.01, currency: "USD" },
    });
    // A second task in the same turn: new window and cost, and no model this time
    turn.addMember("claude", tallyFromUsage(withWrites(6)), {
      sessionId: "m-1",
      model: undefined,
      context: { used: 300, size: 1000 },
      cost: { amount: 0.03, currency: "USD" },
    });

    expect(turn.breakdown.members.claude).toEqual({
      inputTokens: 20,
      outputTokens: 2,
      thoughtTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 10,
      totalTokens: 22,
      sessionId: "m-1",
      model: "sonnet",
      context: { used: 300, size: 1000 },
      cost: { amount: 0.03, currency: "USD" },
    });
    expect(turn.total.cachedWriteTokens).toBe(10);
  });

  it("reports nothing rather than zeroes when no one reported", () => {
    // a team of opencode members, against a gateway that returns no usage
    const turn = new TurnUsage();
    turn.addSupervisor(null);
    turn.addMember("opencode", null);
    expect(turn.reported).toBe(false);
    expect(turn.total).toEqual(EMPTY_TALLY);
  });
});

describe("toAcpUsage", () => {
  it("hands the turn's total back in the shape the protocol wants", () => {
    expect(
      toAcpUsage(
        addTally(EMPTY_TALLY, {
          inputTokens: 5,
          outputTokens: 2,
          thoughtTokens: 1,
          cachedReadTokens: 3,
          cachedWriteTokens: 4,
          totalTokens: 7,
        }),
      ),
    ).toEqual({
      totalTokens: 7,
      inputTokens: 5,
      outputTokens: 2,
      thoughtTokens: 1,
      cachedReadTokens: 3,
      cachedWriteTokens: 4,
    });
  });
});
