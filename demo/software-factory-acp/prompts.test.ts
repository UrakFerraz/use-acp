import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_PRESETS } from "./adw-catalog.ts";
import { loadConfig } from "./config.ts";
import { firstMessage, loadAgentPrompts, render, saveAudit } from "./prompts.ts";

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

describe("loadAgentPrompts", () => {
  const vars = {
    prompt: "rename getUser",
    previous_envelope: "(none)",
    context_handoff_dir: "/tmp/sessions/ab12cd34/context_handoff",
    attachments: "(none)",
    design_guide: "DESIGN/DESIGN.md",
  };

  it.each(
    CONFIG_PRESETS.map((preset) => preset.id),
  )("renders every agent's prompts in the %s config", (id) => {
    for (const agent of loadConfig(id).agents) {
      // The values the design-system ADWs add for roles that serve both of them
      const { system, user } = loadAgentPrompts(agent, {
        ...vars,
        workflow: "component",
        urls: "- http://localhost:3000/design-system/quote",
        checklist_items: "1, 2, 3",
        brief_path: "/tmp/sessions/ab12cd34/context_handoff/brief.md",
        // lp_release's
        slug: "summer",
        spec_path: "/tmp/sessions/ab12cd34/context_handoff/release/summer.md",
        site_url: "https://lp.example.test",
        branch: "aos/card-1",
        uploaded: "- #42 banner.png (/uploads/banner.png)",
      });
      expect(system).toMatch(/^# /);
      expect(user).toContain("rename getUser");
      expect(user).toContain("/tmp/sessions/ab12cd34/context_handoff");
      expect(user).not.toMatch(/\{\{\w+\}\}/);
      // Every agent ends with a JSON Report the envelope parser reads
      expect(user).toContain("```json");
    }
  });

  it("keeps no pi-only tool names in the ported prompts", () => {
    for (const agent of loadConfig("sssf").agents) {
      const { system } = loadAgentPrompts(agent, vars);
      expect(system).not.toContain("subagent_create");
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
