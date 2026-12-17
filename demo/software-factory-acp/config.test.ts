// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the roster syntax under test is ${VAR}, not a template literal
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADWS, CONFIG_PRESETS } from "./adw-catalog.ts";
import {
  CONFIGS_DIR,
  ConfigError,
  expandEnv,
  listConfigs,
  loadConfig,
  parseConfig,
  resolveAgent,
  thinkingToEffort,
  toAcpMcpServers,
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

  // A roster an ADW is bound to (design-system, agy-cheap) staffs that ADW only
  const BOUND = new Set(ADWS.map((adw) => adw.roster).filter(Boolean));
  const GENERAL_PRESETS = CONFIG_PRESETS.map((p) => p.id).filter((id) => !BOUND.has(id));

  it.each(GENERAL_PRESETS)("%s is valid for every ADW not bound to its own roster", (id) => {
    const cfg = loadConfig(id);
    for (const adw of ADWS.filter((a) => !a.roster)) {
      expect(validateConfig(cfg, adw.requiredAgents)).toEqual([]);
    }
  });

  it("no built-in roster runs on OpenCode, which is out of this version", () => {
    for (const { id } of CONFIG_PRESETS) {
      expect(
        loadConfig(id).agents.filter((a) => a.coding_agent === "opencode"),
        id,
      ).toEqual([]);
    }
  });

  it("every ADW bound to a roster is staffed by it", () => {
    const env = {
      ...process.env,
      LAUNCHPAD_STRAPI_ADMIN_TOKEN: "token",
      LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN: "token",
    };
    for (const adw of ADWS.filter((a) => a.roster)) {
      const cfg = loadConfig(adw.roster as string);
      const agents = [...adw.requiredAgents, ...(adw.optionalAgents ?? [])];
      expect(validateConfig(cfg, agents, env), adw.id).toEqual([]);
    }
  });

  it("lp_release starts without production's Strapi token: only a landing release needs it", () => {
    const env = { ...process.env, LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN: undefined };
    const release = ADWS.find((a) => a.id === "lp_release");
    expect(validateConfig(loadConfig("design-system"), release?.requiredAgents ?? [], env)).toEqual(
      [],
    );
  });

  it("the design-system roster casts each role where the plan put it", () => {
    const cfg = loadConfig("design-system");
    const env = {
      ...process.env,
      LAUNCHPAD_STRAPI_ADMIN_TOKEN: "token",
      LAUNCHPAD_PROD_STRAPI_ADMIN_TOKEN: "token",
    };
    expect(
      validateConfig(
        cfg,
        cfg.agents.map((a) => a.name),
        env,
      ),
    ).toEqual([]);
    const cast = Object.fromEntries(
      cfg.agents.map((a) => [a.name, [a.coding_agent, a.model, a.thinking].join(" ")]),
    );
    expect(cast).toEqual({
      ds_planner: "claude opus medium",
      ds_builder: "claude opus high",
      ds_reviewer: "claude opus high",
      content_editor: "claude opus medium",
      ds_qa: "claude opus medium",
      committer: "agy Gemini 4 Hydrogen (Low) low",
      content_editor_prod: "claude opus medium",
      prod_qa: "claude opus medium",
    });
    // OpenCode is out of this roster: the committer runs on agy's cheapest model
    expect(cfg.agents.filter((a) => a.coding_agent === "opencode")).toEqual([]);
    // Only the editor reaches Strapi, only QA a browser
    expect(resolveAgent(cfg, "content_editor").mcp_servers.map((m) => m.name)).toEqual(["strapi"]);
    expect(resolveAgent(cfg, "ds_qa").mcp_servers.map((m) => m.name)).toEqual(["playwright"]);
    // lp_release's: production's Strapi on the internal network, production in a browser
    expect(resolveAgent(cfg, "content_editor_prod").mcp_servers.map((m) => m.name)).toEqual([
      "strapi",
    ]);
    expect(resolveAgent(cfg, "prod_qa").mcp_servers.map((m) => m.name)).toEqual(["playwright"]);
    // The planner, builder and reviewer read Swiper's docs: carousels are built with Swiper
    for (const role of ["ds_planner", "ds_builder", "ds_reviewer"]) {
      expect(resolveAgent(cfg, role).mcp_servers).toEqual([
        { type: "http", name: "swiper", url: "https://swiperjs.com/mcp", headers: {} },
      ]);
    }
    // Runs keep their scratch space; the playbooks and checks beside it stay protected
    expect(cfg.defaults.data_dir).toBe(".factory/runtime");
    expect(cfg.defaults.protected_files).toContain(".factory/");
    // The browser's own logs are never an agent's work, and never committed
    expect(cfg.defaults.tool_output).toContain(".playwright-mcp/");
    expect(cfg.quality?.test).toEqual(["node", ".factory/check-strapi-schemas.mjs"]);
  });

  it("only the design-system roster designs from the workspace's design guide", () => {
    expect(loadConfig("design-system").design).toEqual({ guide: "DESIGN/DESIGN.md" });
    expect(loadConfig("sssf").design ?? null).toBeNull();
  });

  it("only the design-system roster briefs its planner, from the workspace's own script", () => {
    expect(loadConfig("design-system").planning).toEqual({
      brief: ["node", ".factory/planning-brief.mjs"],
      format: ["node_modules/.bin/prettier", "--write"],
      timeout_seconds: 60,
    });
    expect(loadConfig("claude").planning ?? null).toBeNull();
  });

  it("the design-system roster names the missing Strapi token", () => {
    const cfg = loadConfig("design-system");
    const { LAUNCHPAD_STRAPI_ADMIN_TOKEN: _, ...env } = process.env;
    expect(validateConfig(cfg, ["content_editor"], env)).toEqual([
      expect.stringContaining("LAUNCHPAD_STRAPI_ADMIN_TOKEN"),
    ]);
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
  it("maps upstream's seven levels onto the agents' effort levels, keeping xhigh and max", () => {
    expect(thinkingToEffort("off")).toBeUndefined();
    expect(thinkingToEffort("minimal")).toBe("low");
    expect(thinkingToEffort("medium")).toBe("medium");
    expect(thinkingToEffort("high")).toBe("high");
    // a model without them steps down to high when the member connects (effortChange)
    expect(thinkingToEffort("xhigh")).toBe("xhigh");
    expect(thinkingToEffort("max")).toBe("max");
  });
});

describe("mcp_servers", () => {
  const path = join(tmpdir(), "x", "sssf.config.yaml");
  const roster = [
    "defaults:",
    "  mcp_servers:",
    "    - {name: ignored, command: npx}",
    "agents:",
    "  - name: content_editor",
    "    mcp_servers:",
    "      - type: http",
    "        name: strapi",
    '        url: "${STRAPI_URL:-http://localhost:1337}/mcp"',
    "        headers: {Authorization: 'Bearer ${STRAPI_TOKEN}'}",
    "  - name: qa",
    "    mcp_servers:",
    "      - name: playwright",
    "        command: node",
    '        args: ["@playwright/mcp@0.0.86", --headless]',
    "        env: {DEBUG: '${QA_DEBUG:-0}'}",
    "  - name: builder",
  ].join("\n");

  it("parses http and stdio servers per agent, never inherited from defaults", () => {
    const cfg = parseConfig(roster, "t", path);
    expect(resolveAgent(cfg, "content_editor").mcp_servers).toEqual([
      {
        type: "http",
        name: "strapi",
        url: "${STRAPI_URL:-http://localhost:1337}/mcp",
        headers: { Authorization: "Bearer ${STRAPI_TOKEN}" },
      },
    ]);
    expect(resolveAgent(cfg, "qa").mcp_servers[0]).toMatchObject({
      type: "stdio",
      command: "node",
    });
    expect(resolveAgent(cfg, "builder").mcp_servers).toEqual([]);
  });

  it("expands the environment into ACP's shapes, resolving a bare command on PATH", () => {
    const cfg = parseConfig(roster, "t", path);
    const env = { STRAPI_TOKEN: "secret", PATH: process.env.PATH };
    expect(toAcpMcpServers(resolveAgent(cfg, "content_editor").mcp_servers, env)).toEqual([
      {
        type: "http",
        name: "strapi",
        url: "http://localhost:1337/mcp",
        headers: [{ name: "Authorization", value: "Bearer secret" }],
      },
    ]);
    const [qa] = toAcpMcpServers(resolveAgent(cfg, "qa").mcp_servers, env);
    expect(qa).toMatchObject({
      name: "playwright",
      args: ["@playwright/mcp@0.0.86", "--headless"],
      env: [{ name: "DEBUG", value: "0" }],
    });
    expect(qa && "command" in qa && qa.command).toMatch(/^\/.*\/node$/);
  });

  // This roster's agents have no prompt files: only the MCP problems are under test here
  const mcpProblems = (problems: string[]) => problems.filter((p) => p.includes("MCP server"));

  it("fails validation, naming the variable, only for the agents an ADW needs", () => {
    const cfg = parseConfig(roster, "t", path);
    expect(
      mcpProblems(validateConfig(cfg, ["content_editor"], { PATH: process.env.PATH })),
    ).toEqual([
      'agent "content_editor": MCP server "strapi" needs the environment variable STRAPI_TOKEN, which is not set',
    ]);
    expect(mcpProblems(validateConfig(cfg, ["builder"], {}))).toEqual([]);
  });

  it("reports a command that is not on PATH", () => {
    const cfg = parseConfig(roster.replace("command: node", "command: no-such-mcp"), "t", path);
    expect(mcpProblems(validateConfig(cfg, ["qa"], { PATH: process.env.PATH }))[0]).toMatch(
      /"no-such-mcp" was not found on PATH/,
    );
  });

  it("an empty variable counts as unset", () => {
    expect(() => expandEnv("${X}", { X: "" }, "here")).toThrow(/needs the environment variable X/);
    expect(expandEnv("a${X:-b}c", {}, "here")).toBe("abc");
  });
});
