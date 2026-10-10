import { describe, expect, test } from "vitest";
import { extraModels, snapshotModel, usageDetail } from "./observability-meta.ts";

describe("usageDetail", () => {
  test("says nothing for an agent that attaches nothing", () => {
    expect(usageDetail(null)).toEqual({});
    expect(usageDetail({})).toEqual({});
    expect(usageDetail({ quota: "n/a", "use-acp/agy": 3 })).toEqual({});
  });

  test("reads the agy bridge's model calls, and its warning that the usage is a running total", () => {
    expect(usageDetail({ "use-acp/agy": { runs: 1, modelTurns: 3 } })).toEqual({ model_calls: 3 });
    expect(
      usageDetail({ "use-acp/agy": { runs: 1, modelTurns: 0, usageScope: "session_cumulative" } }),
    ).toEqual({ usage_scope: "session_cumulative" });
  });

  test("names the model that answered a Claude Code turn when one did", () => {
    const usage = (model: string) => ({ model, token_count: { totalTokens: 10 } });
    expect(usageDetail({ quota: { model_usage: [usage("claude-sonnet-5-5")] } })).toEqual({
      model_exact: "claude-sonnet-5-5",
    });
    // Two models and nothing to say which the turn's usage is for
    expect(
      usageDetail({
        quota: { model_usage: [usage("claude-opus-5-5"), usage("claude-haiku-4-5")] },
      }),
    ).toEqual({});
  });
});

describe("a Claude Code turn that more than one model worked on", () => {
  // As stored: the turn's own total is the main model's, and the small model's is beside it
  const meta = {
    quota: {
      token_count: { inputTokens: 2, outputTokens: 1256, totalTokens: 24_421 },
      model_usage: [
        {
          model: "claude-haiku-4-5-20251001",
          token_count: {
            inputTokens: 935,
            outputTokens: 14,
            cachedInputTokens: 0,
            cachedWriteTokens: 0,
            reasoningOutputTokens: 0,
            totalTokens: 949,
          },
        },
        {
          model: "claude-sonnet-5-5",
          token_count: {
            inputTokens: 2,
            outputTokens: 1256,
            cachedInputTokens: 8482,
            cachedWriteTokens: 14_681,
            totalTokens: 24_421,
          },
        },
      ],
    },
  };

  test("is named for the model its own usage is for", () => {
    expect(usageDetail(meta)).toEqual({ model_exact: "claude-sonnet-5-5" });
  });

  test("lists what the other model spent, which the turn's usage leaves out", () => {
    expect(extraModels(meta)).toEqual([
      {
        model: "claude-haiku-4-5-20251001",
        usage: {
          inputTokens: 935,
          outputTokens: 14,
          thoughtTokens: 0,
          cachedReadTokens: 0,
          cachedWriteTokens: 0,
          totalTokens: 949,
        },
      },
    ]);
  });

  test("has no other model when one answered, or when the turn's own figure is missing", () => {
    expect(extraModels(null)).toEqual([]);
    expect(extraModels({ quota: { model_usage: [meta.quota.model_usage[1]] } })).toEqual([]);
    expect(extraModels({ quota: { model_usage: meta.quota.model_usage } })).toEqual([]);
  });
});

describe("snapshotModel", () => {
  test("is the model a usage update names, else null", () => {
    expect(snapshotModel({ "_claude/model": "claude-opus-5-5" })).toBe("claude-opus-5-5");
    expect(snapshotModel({ "_claude/model": 5 })).toBeNull();
    expect(snapshotModel(undefined)).toBeNull();
  });
});
