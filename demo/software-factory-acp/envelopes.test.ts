import { describe, expect, it } from "vitest";
import {
  BuildOutput,
  ChangesOutput,
  DocumentOutput,
  EnvelopeBase,
  fieldNames,
  GenericOutput,
  OUTPUT,
  PlanOutput,
  ReviewOutput,
  ScoutOutput,
  VerifyOutput,
} from "./envelopes.ts";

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
    expect(GenericOutput.parse({ status: "fail" })).toEqual(EnvelopeBase.parse({ status: "fail" }));
  });
});

describe("PlanOutput", () => {
  it("accepts an optional commit_message", () => {
    const parsed = PlanOutput.parse({ status: "success", commit_message: "plan: add feature" });
    expect(parsed.commit_message).toBe("plan: add feature");
  });
});

describe("BuildOutput", () => {
  it("defaults changed_files to an empty array", () => {
    expect(BuildOutput.parse({ status: "success" }).changed_files).toEqual([]);
  });

  it("keeps the files an agent reports", () => {
    const parsed = BuildOutput.parse({ status: "success", changed_files: ["a.ts", "b.ts"] });
    expect(parsed.changed_files).toEqual(["a.ts", "b.ts"]);
  });
});

describe("ScoutOutput", () => {
  it("parses findings with an optional note", () => {
    const parsed = ScoutOutput.parse({
      status: "success",
      findings: [{ file: "src/x.ts" }, { file: "src/y.ts", note: "entry point" }],
    });
    expect(parsed.findings).toEqual([
      { file: "src/x.ts" },
      { file: "src/y.ts", note: "entry point" },
    ]);
  });
});

describe("ReviewOutput", () => {
  it("defaults approved to false and findings/blocking to empty", () => {
    const parsed = ReviewOutput.parse({ status: "success" });
    expect(parsed.approved).toBe(false);
    expect(parsed.findings).toEqual([]);
    expect(parsed.blocking).toEqual([]);
  });

  it("parses a full review", () => {
    const parsed = ReviewOutput.parse({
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
  it("defaults documented_files and accepts optional path/message", () => {
    const parsed = DocumentOutput.parse({ status: "success" });
    expect(parsed.documented_files).toEqual([]);
    expect(parsed.document_path).toBeUndefined();
  });
});

describe("VerifyOutput", () => {
  it("defaults passed to false and failures to empty", () => {
    const parsed = VerifyOutput.parse({ status: "success" });
    expect(parsed.passed).toBe(false);
    expect(parsed.failures).toEqual([]);
  });
});

describe("ChangesOutput", () => {
  it("defaults numeric fields to 0", () => {
    const parsed = ChangesOutput.parse({ status: "success" });
    expect(parsed.insertions).toBe(0);
    expect(parsed.deletions).toBe(0);
  });
});

describe("OUTPUT", () => {
  it("maps every kind to its schema", () => {
    expect(Object.keys(OUTPUT).sort()).toEqual(
      ["build", "changes", "document", "generic", "plan", "review", "scout", "verify"].sort(),
    );
    expect(OUTPUT.build.schema).toBe(BuildOutput);
  });
});

describe("fieldNames", () => {
  it("lists the top-level keys of an object schema", () => {
    expect(fieldNames(EnvelopeBase).sort()).toEqual(
      ["status", "summary", "artifacts", "notes_for_next_agent"].sort(),
    );
  });

  it("includes the extended fields for a role-specific schema", () => {
    expect(fieldNames(BuildOutput)).toEqual(
      expect.arrayContaining(["changed_files", "commit_message"]),
    );
  });
});
