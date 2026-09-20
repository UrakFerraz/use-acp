import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ChatOpenAI } from "@langchain/openai";

/**
 * The supervisor model. It defaults to the OpenAI-compatible gateway opencode is configured
 * with, so a team needs no cloud API key of its own. TEAMS_BASE_URL, TEAMS_API_KEY and
 * TEAMS_MODEL override it.
 */
export const DEFAULT_MODEL = "auto/best-coding-fast";
const DEFAULT_PROVIDER = "omniroute";

export interface Gateway {
  baseURL: string;
  apiKey: string;
}

/** Parses JSON with `//` comments, as opencode writes its config. */
export function parseJsonc(raw: string): unknown {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && raw[i + 1] === "/") {
      while (i < raw.length && raw[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += char;
  }
  return JSON.parse(out);
}

interface OpencodeConfig {
  provider?: Record<string, { options?: { baseURL?: string; apiKey?: string } }>;
}

/** The gateway opencode uses, or undefined when its config has none. */
export function gatewayFromOpencode(
  config: unknown,
  provider = DEFAULT_PROVIDER,
): Gateway | undefined {
  const options = (config as OpencodeConfig)?.provider?.[provider]?.options;
  return options?.baseURL && options.apiKey
    ? { baseURL: options.baseURL, apiKey: options.apiKey }
    : undefined;
}

function readOpencodeGateway(): Gateway | undefined {
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    try {
      const raw = readFileSync(join(homedir(), ".config", "opencode", name), "utf8");
      const gateway = gatewayFromOpencode(parseJsonc(raw));
      if (gateway) return gateway;
    } catch {
      // Try the next file
    }
  }
  return undefined;
}

export function resolveGateway(): Gateway {
  const fromEnv = process.env.TEAMS_BASE_URL;
  if (fromEnv) return { baseURL: fromEnv, apiKey: process.env.TEAMS_API_KEY ?? "unused" };
  const gateway = readOpencodeGateway();
  if (!gateway) {
    throw new Error(
      "No supervisor model: set TEAMS_BASE_URL (and TEAMS_API_KEY), or configure an " +
        `"${DEFAULT_PROVIDER}" provider in ~/.config/opencode/opencode.jsonc`,
    );
  }
  return gateway;
}

/** The model the supervisor runs on, for attributing a run without building one. */
export function supervisorModelName(): string {
  return process.env.TEAMS_MODEL ?? DEFAULT_MODEL;
}

export function createSupervisorModel(model = supervisorModelName()) {
  const { baseURL, apiKey } = resolveGateway();
  // Not `streaming: true`: deepagents' patchToolCallsMiddleware rejects a streamed result.
  // The ACP server streams through LangGraph's message stream instead.
  return new ChatOpenAI({ model, apiKey, configuration: { baseURL }, temperature: 0 });
}
