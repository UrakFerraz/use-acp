import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  artifactsExist,
  diffMatchesClaims,
  filesNonEmpty,
  GateReport,
  jsonParses,
  testsPass,
  verdictConsistent,
} from "./gates.ts";

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "factory-gates-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("GateReport", () => {
  it("passes when every check is ok", () => {
    const report = new GateReport().check("a", true).check("b", true);
    expect(report.passed).toBe(true);
    expect(report.violations).toEqual([]);
  });

  it("formats a violation with its note, or 'failed' when there's none", () => {
    const report = new GateReport().check("a", false, "missing file").check("b", false);
    expect(report.violations).toEqual(["a: missing file", "b: failed"]);
    expect(report.passed).toBe(false);
  });

  it("chains checks fluently", () => {
    const report = new GateReport();
    expect(report.check("a", true)).toBe(report);
  });
});

describe("artifactsExist", () => {
  it("passes when every artifact exists", async () => {
    writeFileSync(join(workspace, "out.md"), "hi");
    const report = await artifactsExist.run(
      { status: "success", artifacts: ["out.md"] },
      { workspace },
    );
    expect(report.passed).toBe(true);
  });

  it("fails for a missing artifact", async () => {
    const report = await artifactsExist.run(
      { status: "success", artifacts: ["missing.md"] },
      { workspace },
    );
    expect(report.passed).toBe(false);
    expect(report.violations[0]).toContain("missing.md");
  });

  it("resolves an absolute artifact path as-is", async () => {
    const abs = join(workspace, "abs.md");
    writeFileSync(abs, "hi");
    const report = await artifactsExist.run(
      { status: "success", artifacts: [abs] },
      { workspace: "/nowhere" },
    );
    expect(report.passed).toBe(true);
  });

  it("passes trivially with no artifacts field", async () => {
    const report = await artifactsExist.run({ status: "success" }, { workspace });
    expect(report.passed).toBe(true);
  });
});

describe("filesNonEmpty", () => {
  it("fails for a zero-byte artifact", async () => {
    writeFileSync(join(workspace, "empty.md"), "");
    const report = await filesNonEmpty.run(
      { status: "success", artifacts: ["empty.md"] },
      { workspace },
    );
    expect(report.passed).toBe(false);
  });

  it("passes for a non-empty artifact", async () => {
    writeFileSync(join(workspace, "full.md"), "content");
    const report = await filesNonEmpty.run(
      { status: "success", artifacts: ["full.md"] },
      { workspace },
    );
    expect(report.passed).toBe(true);
  });

  it("skips a missing artifact rather than double-reporting it", async () => {
    const report = await filesNonEmpty.run(
      { status: "success", artifacts: ["missing.md"] },
      { workspace },
    );
    expect(report.checks).toEqual([]);
  });
});

describe("jsonParses", () => {
  it("passes for valid JSON", async () => {
    writeFileSync(join(workspace, "data.json"), '{"a":1}');
    const report = await jsonParses.run(
      { status: "success", artifacts: ["data.json"] },
      { workspace },
    );
    expect(report.passed).toBe(true);
  });

  it("fails for invalid JSON", async () => {
    writeFileSync(join(workspace, "bad.json"), "{not json");
    const report = await jsonParses.run(
      { status: "success", artifacts: ["bad.json"] },
      { workspace },
    );
    expect(report.passed).toBe(false);
  });

  it("ignores non-.json artifacts", async () => {
    writeFileSync(join(workspace, "notes.md"), "not json at all");
    const report = await jsonParses.run(
      { status: "success", artifacts: ["notes.md"] },
      { workspace },
    );
    expect(report.checks).toEqual([]);
  });
});

describe("diffMatchesClaims", () => {
  it("fails when a claimed changed file doesn't exist", async () => {
    const report = await diffMatchesClaims.run(
      { status: "success", changed_files: ["ghost.ts"] },
      { workspace },
    );
    expect(report.passed).toBe(false);
  });

  it("passes when every changed file exists", async () => {
    writeFileSync(join(workspace, "real.ts"), "export {};");
    const report = await diffMatchesClaims.run(
      { status: "success", changed_files: ["real.ts"] },
      { workspace },
    );
    expect(report.passed).toBe(true);
  });

  it("passes trivially with no changed_files field", async () => {
    const report = await diffMatchesClaims.run({ status: "success" }, { workspace });
    expect(report.passed).toBe(true);
  });
});

describe("verdictConsistent", () => {
  it("records upstream's three checks, with evidence, when the verdict holds", async () => {
    const report = await verdictConsistent.run(
      { status: "success", approved: false, blocking: ["add tests"], findings: [] },
      { workspace },
    );
    expect(report.checks).toEqual([
      { item: "approved vs blocking", ok: true, note: "1 blocking item(s), not approved" },
      { item: "approved vs findings", ok: true, note: "every requirement met" },
      { item: "rejection names a problem", ok: true, note: "verdict is supported" },
    ]);
  });

  it("passes when approved=true and nothing blocks it", async () => {
    const report = await verdictConsistent.run(
      { status: "success", approved: true, blocking: [], findings: [{ met: true }] },
      { workspace },
    );
    expect(report.passed).toBe(true);
  });

  it("fails when approved=true but something is blocking", async () => {
    const report = await verdictConsistent.run(
      { status: "success", approved: true, blocking: ["needs work"], findings: [] },
      { workspace },
    );
    expect(report.passed).toBe(false);
  });

  it("fails when approved=true but a finding wasn't met", async () => {
    const report = await verdictConsistent.run(
      { status: "success", approved: true, blocking: [], findings: [{ met: false }] },
      { workspace },
    );
    expect(report.passed).toBe(false);
  });

  it("fails when approved=false but nothing blocks and everything is met", async () => {
    const report = await verdictConsistent.run(
      { status: "success", approved: false, blocking: [], findings: [{ met: true }] },
      { workspace },
    );
    expect(report.passed).toBe(false);
  });
});

describe("testsPass", () => {
  it("passes on exit 0 and keeps the output tail as evidence on a failure", async () => {
    const ok = await testsPass(["node", "-e", "process.exit(0)"]).run({}, { workspace });
    expect(ok.checks[0]).toMatchObject({ ok: true, note: "exit 0" });
    const bad = await testsPass(["node", "-e", "console.log('boom'); process.exit(3)"]).run(
      {},
      { workspace },
    );
    expect(bad.passed).toBe(false);
    expect(bad.checks[0]?.note).toMatch(/^exit 3\nboom/);
  });
});
