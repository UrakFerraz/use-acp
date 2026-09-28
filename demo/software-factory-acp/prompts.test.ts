import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { firstMessage, loadRolePrompts, render, saveAudit } from "./prompts.ts";
import { rosterById } from "./roster.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-prompts-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("render", () => {
  it("replaces every {{key}} occurrence", () => {
    expect(render("hi {{name}}, {{name}}!", { name: "world" })).toBe("hi world, world!");
  });

  it("leaves an unknown placeholder untouched", () => {
    expect(render("{{known}} {{unknown}}", { known: "yes" })).toBe("yes {{unknown}}");
  });

  it("substitutes an empty string for a var explicitly set to empty", () => {
    expect(render("[{{x}}]", { x: "" })).toBe("[]");
  });
});

describe("loadRolePrompts", () => {
  const vars = {
    prompt: "rename getUser",
    previous_envelope: "(none)",
    context_handoff_dir: "/tmp/handoff",
    adw_id: "plan_build",
  };

  it("reads and renders every role's system and user prompts", () => {
    const roster = rosterById("claude-only");
    for (const role of Object.values(roster?.roles ?? {})) {
      const { system, user } = loadRolePrompts(role, vars);
      expect(system).toContain("plan_build");
      expect(user).toContain("rename getUser");
      // The instruction to end with a fenced JSON envelope must survive in every role's prompt
      expect(user).toContain("```json");
    }
  });
});

describe("firstMessage", () => {
  it("wraps the system prompt and appends the user prompt", () => {
    const combined = firstMessage("be helpful", "do the thing");
    expect(combined).toBe(
      "<system_instructions>\nbe helpful\n</system_instructions>\n\ndo the thing",
    );
  });
});

describe("saveAudit", () => {
  it("writes the file, creating parent directories as needed", () => {
    const path = saveAudit(join(dir, "nested", "deep"), "prompt.md", "hello");
    expect(path).toBe(join(dir, "nested", "deep", "prompt.md"));
    expect(readFileSync(path, "utf8")).toBe("hello");
  });
});
