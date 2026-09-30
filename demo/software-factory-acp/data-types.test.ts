import { describe, expect, it } from "vitest";
import {
  BuildOutput,
  ChangesOutput,
  checkPhaseParams,
  DocumentOutput,
  EnvelopeBase,
  fieldNames,
  GenericOutput,
  PlanOutput,
  ReviewOutput,
  ScoutOutput,
  UsageBreakdown,
  VerifyOutput,
} from "./data-types.ts";

describe("EnvelopeBase", () => {
  it("defaults optional fields when only status is given", () => {
    const parsed = EnvelopeBase.parse({ status: "success" });
    expect(parsed).toEqual({
      status: "success",
      summary: "",
      artifacts: [],
      notes_for_next_agent: "",
    });
  });

  it("rejects an unknown status", () => {
    expect(() => EnvelopeBase.parse({ status: "maybe" })).toThrow();
  });
});

describe("GenericOutput", () => {
  it("is the same shape as EnvelopeBase", () => {
    expect(GenericOutput.schema.parse({ status: "fail" })).toEqual(
      EnvelopeBase.parse({ status: "fail" }),
    );
    expect(GenericOutput.name).toBe("GenericOutput");
  });
});

describe("PlanOutput", () => {
  it("defaults commit_message to empty, so `||` falls back like upstream's `or`", () => {
    expect(PlanOutput.schema.parse({ status: "success" }).commit_message).toBe("");
  });

  it("accepts a commit_message", () => {
    const parsed = PlanOutput.schema.parse({
      status: "success",
      commit_message: "plan: add feature",
    });
    expect(parsed.commit_message).toBe("plan: add feature");
  });
});

describe("BuildOutput", () => {
  it("defaults changed_files to an empty array", () => {
    expect(BuildOutput.schema.parse({ status: "success" }).changed_files).toEqual([]);
  });

  it("keeps the files an agent reports", () => {
    const parsed = BuildOutput.schema.parse({ status: "success", changed_files: ["a.ts", "b.ts"] });
    expect(parsed.changed_files).toEqual(["a.ts", "b.ts"]);
  });
});

describe("ScoutOutput", () => {
  it("parses findings with an optional note", () => {
    const parsed = ScoutOutput.schema.parse({
      status: "success",
      findings: [{ file: "src/x.ts" }, { file: "src/y.ts", note: "entry point" }],
    });
    expect(parsed.findings).toEqual([
      { file: "src/x.ts", note: "" },
      { file: "src/y.ts", note: "entry point" },
    ]);
  });
});

describe("ReviewOutput", () => {
  it("defaults approved to false and findings/blocking to empty", () => {
    const parsed = ReviewOutput.schema.parse({ status: "success" });
    expect(parsed.approved).toBe(false);
    expect(parsed.findings).toEqual([]);
    expect(parsed.blocking).toEqual([]);
  });

  it("parses a full review", () => {
    const parsed = ReviewOutput.schema.parse({
      status: "success",
      approved: true,
      findings: [{ requirement: "logs in", met: true, evidence: "screenshot" }],
      blocking: [],
    });
    expect(parsed.approved).toBe(true);
    expect(parsed.findings[0]?.met).toBe(true);
  });
});

describe("DocumentOutput", () => {
  it("defaults documented_files, path and message", () => {
    const parsed = DocumentOutput.schema.parse({ status: "success" });
    expect(parsed.documented_files).toEqual([]);
    expect(parsed.document_path).toBe("");
    expect(parsed.commit_message).toBe("");
  });
});

describe("VerifyOutput", () => {
  it("defaults passed to false and failures to empty", () => {
    const parsed = VerifyOutput.schema.parse({ status: "success" });
    expect(parsed.passed).toBe(false);
    expect(parsed.failures).toEqual([]);
  });
});

describe("ChangesOutput", () => {
  it("defaults numeric fields to 0", () => {
    const parsed = ChangesOutput.schema.parse({ status: "success" });
    expect(parsed.insertions).toBe(0);
    expect(parsed.deletions).toBe(0);
  });
});

describe("fieldNames", () => {
  it("lists the top-level keys of an output type", () => {
    expect(fieldNames(GenericOutput).sort()).toEqual(
      ["status", "summary", "artifacts", "notes_for_next_agent"].sort(),
    );
  });

  it("includes the extended fields for an agent-specific type", () => {
    expect(fieldNames(BuildOutput)).toEqual(
      expect.arrayContaining(["changed_files", "commit_message"]),
    );
  });
});

describe("checkPhaseParams", () => {
  const base = { name: "commit_plan", kind: "code" as const, owner: "git" };

  it("rejects a blank description", () => {
    expect(() => checkPhaseParams({ ...base, description: "  " })).toThrow(/is required/);
  });

  it("rejects a description that only restates the name", () => {
    expect(() => checkPhaseParams({ ...base, description: "Commit plan." })).toThrow(
      /only restates the phase name/,
    );
  });

  it("normalizes whitespace and defaults retries to 0", () => {
    expect(
      checkPhaseParams({ ...base, description: "Put the spec  on record\n first" }),
    ).toMatchObject({ description: "Put the spec on record first", retries: 0 });
  });
});

describe("UsageBreakdown", () => {
  it("sums ACP turns and their cost deltas", () => {
    const usage = new UsageBreakdown();
    usage.addTurn(
      {
        inputTokens: 100,
        outputTokens: 40,
        totalTokens: 640,
        cachedReadTokens: 500,
        thoughtTokens: 10,
      },
      0.25,
    );
    usage.addTurn(undefined, 0.05);
    usage.addTurn({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }, Number.NaN);
    expect(usage.toJSON()).toEqual({
      input_tokens: 110,
      output_tokens: 45,
      cache_read_tokens: 500,
      cache_write_tokens: 0,
      reasoning_tokens: 10,
      total_tokens: 655,
      total_cost: 0.3,
    });
  });
});
