import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADWS, CONFIG_PRESETS } from "./adw-catalog.ts";
import {
  CONFIGS_DIR,
  ConfigError,
  listConfigs,
  loadConfig,
  parseConfig,
  resolveAgent,
  thinkingToEffort,
  validateConfig,
  workspaceConfigPath,
} from "./config.ts";

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "factory-config-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe("built-in presets", () => {
  it("the catalog's preset list matches the YAML files on disk", () => {
    const files = readdirSync(CONFIGS_DIR).filter((f) => f.endsWith(".yaml"));
    expect(files).toHaveLength(CONFIG_PRESETS.length);
  });

  it.each(CONFIG_PRESETS.map((p) => p.id))("%s is valid for every ADW", (id) => {
    const cfg = loadConfig(id);
    for (const adw of ADWS) {
      expect(validateConfig(cfg, adw.requiredAgents)).toEqual([]);
    }
  });

  it("the default roster keeps upstream's write permissions and the view's validated colors", () => {
    const cfg = loadConfig("sssf");
    expect(resolveAgent(cfg, "planner")).toMatchObject({
      color: "#d95926",
      writes: ["specs/"],
      thinking: "high",
    });
    // no `writes` key: the builder is the one unrestricted agent
    expect(resolveAgent(cfg, "builder").writes).toBeNull();
    expect(resolveAgent(cfg, "reviewer").writes).toEqual([]);
    expect(cfg.defaults.data_dir).toBe(".factory");
  });
});

describe("parseConfig", () => {
  const path = join(tmpdir(), "x", "sssf.config.yaml");

  it("merges defaults into agents that do not set their own (upstream's setdefault)", () => {
    const cfg = parseConfig(
      [
        "defaults:",
        "  coding_agent: codex",
        "  model: gpt-5",
        "  thinking: low",
        "  tools: [read]",
        "agents:",
        "  - name: builder",
        "  - name: reviewer",
        "    coding_agent: claude",
        "    model: null",
        "    writes: []",
      ].join("\n"),
      "test",
      path,
    );
    expect(resolveAgent(cfg, "builder")).toMatchObject({
      coding_agent: "codex",
      model: "gpt-5",
      thinking: "low",
      tools: ["read"],
      writes: null,
    });
    // an explicit null is the agent's own choice, not a gap for the default to fill
    expect(resolveAgent(cfg, "reviewer")).toMatchObject({
      coding_agent: "claude",
      model: null,
      writes: [],
    });
  });

  it("gives an agent without prompt_engineering the built-in prompts for its name", () => {
    const cfg = parseConfig("agents:\n  - name: planner\n", "test", path);
    expect(resolveAgent(cfg, "planner").prompt_engineering.system).toMatch(
      /prompts\/planner\/system\.md$/,
    );
  });

  it("falls back to a color for an agent that names none", () => {
    const cfg = parseConfig("agents:\n  - name: builder\n  - name: auditor\n", "test", path);
    expect(resolveAgent(cfg, "builder").color).toBe("#3987e5");
    expect(resolveAgent(cfg, "auditor").color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("rejects an unknown thinking level with the path to it", () => {
    expect(() =>
      parseConfig("agents:\n  - name: builder\n    thinking: turbo\n", "t", path),
    ).toThrow(/agents\.0\.thinking/);
  });
});

describe("validateConfig", () => {
  it("names a missing agent and the ones that exist", () => {
    const cfg = parseConfig("agents:\n  - name: builder\n", "test", join(workspace, "c.yaml"));
    expect(validateConfig(cfg, ["reviewer"])).toEqual([
      'agent "reviewer" is not defined in config test -- available: builder',
    ]);
  });

  it("rejects a coding agent the demo cannot reach", () => {
    const cfg = parseConfig(
      "agents:\n  - name: builder\n    coding_agent: teams\n",
      "test",
      join(workspace, "c.yaml"),
    );
    expect(validateConfig(cfg, ["builder"])[0]).toMatch(/coding_agent "teams" is not one of/);
  });

  it("reports a prompt file that is not there", () => {
    const cfg = parseConfig(
      "agents:\n  - name: builder\n    prompt_engineering: {system: nope.md, user: nope.md}\n",
      "test",
      join(workspace, "c.yaml"),
    );
    expect(validateConfig(cfg, ["builder"])).toHaveLength(2);
  });
});

describe("workspace config", () => {
  it("is listed and loadable once .factory/sssf.config.yaml exists", () => {
    expect(listConfigs(workspace).map((c) => c.id)).not.toContain("workspace");
    mkdirSync(join(workspace, ".factory"));
    writeFileSync(workspaceConfigPath(workspace), "agents:\n  - name: builder\n");
    expect(listConfigs(workspace).map((c) => c.id)).toContain("workspace");
    const cfg = loadConfig("workspace", workspace);
    expect(cfg.id).toBe("workspace");
    expect(validateConfig(cfg, ["builder"])).toEqual([]);
  });

  it("an unknown id is a ConfigError naming what is available", () => {
    expect(() => loadConfig("nope", workspace)).toThrow(ConfigError);
    expect(() => loadConfig("nope", workspace)).toThrow(/available: sssf, frontier, claude/);
  });
});

describe("thinkingToEffort", () => {
  it("maps upstream's seven levels onto low/medium/high", () => {
    expect(thinkingToEffort("off")).toBeUndefined();
    expect(thinkingToEffort("minimal")).toBe("low");
    expect(thinkingToEffort("medium")).toBe("medium");
    expect(thinkingToEffort("xhigh")).toBe("high");
    expect(thinkingToEffort("max")).toBe("high");
  });
});
