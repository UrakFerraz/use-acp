import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@agentclientprotocol/sdk";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { AGENT_CONFIGS } from "../lib/agents.ts";
import { agentColor } from "../lib/factory-palette.ts";
import {
  type AgentName,
  CONFIG_PRESETS,
  type ConfigPreset,
  WORKSPACE_CONFIG_ID,
} from "./adw-catalog.ts";

/**
 * The factory's config: sssf.config.yaml, ported. One agent, one prompt, one purpose.
 *
 * Upstream runs every agent on the `pi` coding agent and names models `provider/id`. Here an
 * agent runs on one of the demo's ACP agents (claude, codex, opencode, agy), so `coding_agent` is
 * that agent's id, and `model`/`thinking` are preferences matched against what the agent offers
 * (see teams-acp/session-config.ts): a model it doesn't offer leaves it on its own default.
 */

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const CONFIGS_DIR = join(MODULE_DIR, "configs");
export const PROMPTS_DIR = join(MODULE_DIR, "prompts");

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Thinking = (typeof THINKING_LEVELS)[number];

/** The ACP agents a factory agent can run on: every demo agent that is a real coding agent. */
export const CODING_AGENTS = ["claude", "codex", "opencode", "agy"] as const;

const DEFAULT_PROTECTED_FILES = ["demo/software-factory-acp/", ".factory/*.yaml", ".env", ".env.*"];

const pathList = z.array(z.string().min(1));

const DefaultsSchema = z.object({
  coding_agent: z.string().default("claude"),
  model: z.string().nullish(),
  thinking: z.enum(THINKING_LEVELS).default("medium"),
  color: z.string().default(""),
  harness_engineering: pathList.default([]),
  /** Roster-wide tool allowlist; null = every tool. Advisory over ACP (see README of config). */
  tools: pathList.nullable().default(null),
  writes: pathList.nullish(),
  /** Off-limits to every agent that does not name them in its own `writes` */
  protected_files: pathList.default(DEFAULT_PROTECTED_FILES),
  /** Runtime home: {data_dir}/sessions/{adw_id}/{agent}/ -- always writable by every agent */
  data_dir: z.string().default(".factory"),
  /**
   * Directories tools write on their own (a browser's console logs and page snapshots, which the
   * Playwright MCP puts in `.playwright-mcp/` unless told otherwise): every agent may write them,
   * and the factory neither records nor commits what lands there.
   */
  tool_output: pathList.default([".playwright-mcp/", ".playwright-cli/"]),
});

const stringMap = z.record(z.string(), z.string());

/**
 * An MCP server one agent's session gets (ACP `newSession.mcpServers`). Written as maps in YAML
 * and turned into ACP's shapes by `toAcpMcpServers`. Any value may name `${VAR}` or
 * `${VAR:-default}`, read from the factory's environment when the member is created -- secrets
 * such as API tokens stay out of the roster.
 */
const McpServerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("http"),
    name: z.string().min(1),
    url: z.string().min(1),
    headers: stringMap.default({}),
  }),
  z.object({
    type: z.literal("stdio"),
    name: z.string().min(1),
    /** A bare name (npx) is looked up on PATH: ACP wants an absolute path */
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: stringMap.default({}),
  }),
]);

const AgentSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9_-]+$/, "an agent name is a single word"),
  coding_agent: z.string(),
  model: z.string().nullish(),
  thinking: z.enum(THINKING_LEVELS),
  color: z.string(),
  purpose: z.string().default(""),
  prompt_engineering: z.object({ system: z.string(), user: z.string() }),
  harness_engineering: pathList.default([]),
  tools: pathList.nullable().default(null),
  /** null = unrestricted (except protected_files) · [] = read-only · [...] = only these paths */
  writes: pathList.nullable().default(null),
  /** MCP servers this agent's session gets. Per agent only: never inherited from `defaults`. */
  mcp_servers: z.preprocess(
    (servers) =>
      Array.isArray(servers)
        ? servers.map((s) =>
            s && typeof s === "object" && !("type" in s) ? { ...s, type: "stdio" } : s,
          )
        : servers,
    z.array(McpServerSchema).default([]),
  ),
});

/** One deterministic quality command, as an argv (never a shell string). null = not configured. */
const argv = z.array(z.string().min(1)).min(1).nullable();

const QualitySchema = z.object({
  test: argv.default(null),
  lint: argv.default(null),
  typecheck: argv.default(null),
  build: argv.default(null),
  timeout_seconds: z.number().int().positive().default(120),
  test_timeout_seconds: z.number().int().positive().default(600),
});

/**
 * What the factory prepares for a planner before it starts, so it doesn't rediscover the repo on
 * every run. Both commands are the workspace's own, argv lists run from its root.
 */
const PlanningSchema = z.object({
  /**
   * Prints a markdown brief to stdout (playbooks, components, existing pages, media): the
   * planner reads it instead of exploring. Gets FACTORY_REQUEST and FACTORY_WORKFLOW.
   */
  brief: argv.default(null),
  /** Formats the spec the factory copies into the repo; the file's path is appended */
  format: argv.default(null),
  timeout_seconds: z.number().int().positive().default(60),
});

/**
 * The workspace's design guide (`design-guide.ts`): one markdown file, the project's own, that
 * the design-system agents design pages from and the gates read rules from.
 */
const DesignSchema = z.object({
  /** Workspace-relative */
  guide: z.string().min(1).default("DESIGN/DESIGN.md"),
});

const ObservabilitySchema = z.object({
  /** Where the tracer POSTs its batches */
  api: z.string().default("http://127.0.0.1:3010/api/factory/ingest"),
  /** The visualizer's live-poll cadence */
  poll_ms: z.number().int().positive().default(500),
});

const ConfigSchema = z.object({
  defaults: DefaultsSchema.prefault({}),
  observability: ObservabilitySchema.prefault({}),
  quality: QualitySchema.nullish(),
  planning: PlanningSchema.nullish(),
  design: DesignSchema.nullish(),
  agents: z.array(AgentSchema).default([]),
});

export type AgentConfig = z.infer<typeof AgentSchema>;
export type McpServerConfig = z.infer<typeof McpServerSchema>;
export type QualityConfig = z.infer<typeof QualitySchema>;
export type PlanningConfig = z.infer<typeof PlanningSchema>;
export type DesignConfig = z.infer<typeof DesignSchema>;

export interface SssfConfig extends z.infer<typeof ConfigSchema> {
  /** The preset id this config was loaded as (sssf, frontier, claude, workspace) */
  id: string;
  /** The file it was loaded from */
  path: string;
}

/** Where each built-in preset's YAML lives. */
function presetPath(id: string): string {
  return join(CONFIGS_DIR, id === "sssf" ? "sssf.config.yaml" : `sssf.${id}.config.yaml`);
}

/** The workspace's own config, which the factory picks up as the "workspace" preset. */
export function workspaceConfigPath(workspace: string): string {
  return join(workspace, ".factory", "sssf.config.yaml");
}

/** Every config the factory can run with in this workspace: the built-ins, then the workspace's. */
export function listConfigs(workspace: string | undefined): ConfigPreset[] {
  const presets: ConfigPreset[] = [...CONFIG_PRESETS];
  if (workspace && existsSync(workspaceConfigPath(workspace))) {
    presets.push({
      id: WORKSPACE_CONFIG_ID,
      name: "Workspace config",
      description: "This repository's own .factory/sssf.config.yaml.",
    });
  }
  return presets;
}

/**
 * Resolves a prompt reference: relative to the config file first (upstream's rule), then as a
 * path under the built-in prompts/ directory, so a workspace config can point at `builder/user.md`
 * and reuse the factory's own prompts.
 */
function resolvePromptPath(ref: string, configDir: string): string {
  if (isAbsolute(ref)) return ref;
  const beside = resolve(configDir, ref);
  if (existsSync(beside)) return beside;
  const builtin = join(PROMPTS_DIR, ref);
  return existsSync(builtin) ? builtin : beside;
}

/**
 * Parses a config's YAML text, applying upstream's merge rule: every agent inherits
 * `coding_agent, model, thinking, color, tools, writes` and `harness_engineering` from `defaults`
 * unless it sets its own. An agent without `prompt_engineering` gets the built-in prompts for its
 * name, so a roster that only re-casts models stays a few lines long.
 */
export function parseConfig(text: string, id: string, path: string): SssfConfig {
  const raw = (parseYaml(text) ?? {}) as Record<string, unknown>;
  const defaults = (raw.defaults ?? {}) as Record<string, unknown>;
  const agents = Array.isArray(raw.agents) ? (raw.agents as Record<string, unknown>[]) : [];
  const configDir = dirname(path);

  const merged = agents.map((agent) => {
    const out: Record<string, unknown> = { ...agent };
    for (const key of ["coding_agent", "model", "thinking", "color", "tools", "writes"]) {
      if (!(key in out) && key in defaults) out[key] = defaults[key];
    }
    if (!("harness_engineering" in out))
      out.harness_engineering = defaults.harness_engineering ?? [];
    out.coding_agent ??= "claude";
    out.thinking ??= "medium";
    const name = String(out.name ?? "");
    out.color = agentColor(name, typeof out.color === "string" ? out.color : undefined);
    const prompts = (out.prompt_engineering ?? {}) as { system?: string; user?: string };
    out.prompt_engineering = {
      system: resolvePromptPath(prompts.system ?? `${name}/system.md`, configDir),
      user: resolvePromptPath(prompts.user ?? `${name}/user.md`, configDir),
    };
    return out;
  });

  const parsed = ConfigSchema.safeParse({ ...raw, agents: merged });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`config ${id} (${path}) is invalid:\n- ${issues.join("\n- ")}`);
  }
  return { ...parsed.data, id, path };
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Loads a config by preset id (or "workspace"), or from an explicit YAML path. */
export function loadConfig(idOrPath: string, workspace?: string): SssfConfig {
  let path: string;
  let id = idOrPath;
  if (idOrPath === WORKSPACE_CONFIG_ID) {
    if (!workspace) throw new ConfigError("the workspace config needs a workspace");
    path = workspaceConfigPath(workspace);
  } else if (CONFIG_PRESETS.some((preset) => preset.id === idOrPath)) {
    path = presetPath(idOrPath);
  } else if (idOrPath.endsWith(".yaml") || idOrPath.endsWith(".yml")) {
    path = workspace ? resolve(workspace, idOrPath) : resolve(idOrPath);
    id = idOrPath;
  } else {
    const known = listConfigs(workspace).map((c) => c.id);
    throw new ConfigError(`unknown config "${idOrPath}" -- available: ${known.join(", ")}`);
  }
  if (!existsSync(path)) throw new ConfigError(`config ${id}: ${path} does not exist`);
  return parseConfig(readFileSync(path, "utf8"), id, path);
}

/** An agent by name, or an error naming the ones that exist (upstream's `resolve`). */
export function resolveAgent(cfg: SssfConfig, name: AgentName): AgentConfig {
  const agent = cfg.agents.find((a) => a.name === name);
  if (!agent) {
    throw new ConfigError(
      `agent "${name}" is not defined in config ${cfg.id} -- available: ${cfg.agents.map((a) => a.name).join(", ")}`,
    );
  }
  return agent;
}

/**
 * Fail fast (upstream's `validate`): every agent an ADW needs must resolve to something that can
 * actually run -- a known ACP agent with a websocket to reach it, and both prompt files on disk.
 * Returns the problems; an empty list means the config is ready for that ADW.
 */
export function validateConfig(
  cfg: SssfConfig,
  required: AgentName[],
  env: EnvLookup = process.env,
): string[] {
  const problems: string[] = [];
  for (const name of required) {
    const agent = cfg.agents.find((a) => a.name === name);
    if (!agent) {
      problems.push(
        `agent "${name}" is not defined in config ${cfg.id} -- available: ${cfg.agents.map((a) => a.name).join(", ") || "none"}`,
      );
      continue;
    }
    if (!(CODING_AGENTS as readonly string[]).includes(agent.coding_agent)) {
      problems.push(
        `agent "${name}": coding_agent "${agent.coding_agent}" is not one of ${CODING_AGENTS.join(", ")}`,
      );
    } else if (!wsUrlFor(agent.coding_agent)) {
      problems.push(`agent "${name}": no websocket configured for "${agent.coding_agent}"`);
    }
    for (const label of ["system", "user"] as const) {
      const path = agent.prompt_engineering[label];
      if (!existsSync(path)) problems.push(`agent "${name}": ${label} prompt not found: ${path}`);
    }
    try {
      toAcpMcpServers(agent.mcp_servers, env);
    } catch (error) {
      problems.push(`agent "${name}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

/** Environment lookups the MCP expansion may read: the process's by default, a fixture in tests. */
export type EnvLookup = Record<string, string | undefined>;

const ENV_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/** Expands `${VAR}` / `${VAR:-default}`; a variable that is unset (or empty) with no default throws. */
export function expandEnv(value: string, env: EnvLookup, where: string): string {
  return value.replace(ENV_REF, (_match, name: string, fallback: string | undefined) => {
    const found = env[name];
    if (found !== undefined && found !== "") return found;
    if (fallback !== undefined) return fallback;
    throw new ConfigError(`${where} needs the environment variable ${name}, which is not set`);
  });
}

/** A bare command name resolved on PATH, as ACP's stdio servers need an absolute path. */
export function resolveCommand(command: string, env: EnvLookup): string {
  if (isAbsolute(command) || command.includes("/")) return resolve(command);
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, command);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here: keep looking
    }
  }
  throw new ConfigError(`MCP server command "${command}" was not found on PATH`);
}

/** An agent's `mcp_servers`, expanded and in ACP's `newSession` shape. Throws ConfigError. */
export function toAcpMcpServers(
  servers: McpServerConfig[],
  env: EnvLookup = process.env,
): McpServer[] {
  return servers.map((server): McpServer => {
    const where = `MCP server "${server.name}"`;
    const pairs = (map: Record<string, string>) =>
      Object.entries(map).map(([name, value]) => ({ name, value: expandEnv(value, env, where) }));
    if (server.type === "http") {
      return {
        type: "http",
        name: server.name,
        url: expandEnv(server.url, env, where),
        headers: pairs(server.headers),
      };
    }
    return {
      name: server.name,
      command: resolveCommand(expandEnv(server.command, env, where), env),
      args: server.args.map((arg) => expandEnv(arg, env, where)),
      env: pairs(server.env),
    };
  });
}

/** The websocket the demo reaches an ACP agent on (demo/lib/agents.ts). */
export function wsUrlFor(codingAgent: string): string | undefined {
  return AGENT_CONFIGS.find((a) => a.id === codingAgent)?.wsUrl;
}

/**
 * Upstream's thinking ladder, on the effort levels ACP agents offer (low/medium/high, and
 * xhigh/max on models that have them). The value is matched fuzzily against the agent's own
 * options; one the agent doesn't offer steps down xhigh -> high (teams-acp/session-config.ts
 * `effortChange`), and an agent without effort just ignores it.
 */
export function thinkingToEffort(thinking: Thinking): string | undefined {
  switch (thinking) {
    case "off":
      return undefined;
    case "minimal":
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    default:
      return thinking;
  }
}

/** The data_dir as a prefix path, which every agent may always write (its own reports). */
export function dataDirPrefix(cfg: SssfConfig): string {
  return `${cfg.defaults.data_dir.replace(/\/+$/, "")}/`;
}
