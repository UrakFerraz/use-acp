import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentConfig } from "./config.ts";

/** The placeholders every prompt template gets (upstream's `variables`). */
export interface PromptVars {
  prompt: string;
  /** The previous envelope, 2-space JSON, or "(none)" */
  previous_envelope: string;
  context_handoff_dir: string;
  /** The request's attached images, one `- path` per line, or "(none)" */
  attachments: string;
  /** The workspace's design guide (the roster's `design.guide`), or "(none)" */
  design_guide: string;
}

// Matches {{key}} anywhere in a template, non-greedy on the key so adjacent placeholders don't
// swallow each other.
const PLACEHOLDER_RE = /\{\{(\w+)\}\}/g;

/** Replaces every `{{key}}` in `template` with `vars[key]`, leaving unknown keys untouched. */
export function render(template: string, vars: Record<string, string>): string {
  return template.replace(PLACEHOLDER_RE, (match, key: string) =>
    Object.hasOwn(vars, key) ? (vars[key] ?? "") : match,
  );
}

/** Reads an agent's system/user prompt files off disk and renders them against this call's vars. */
export function loadAgentPrompts(
  agent: Pick<AgentConfig, "prompt_engineering">,
  vars: PromptVars & Record<string, string>,
): { system: string; user: string } {
  const rendered: Record<string, string> = { ...vars };
  const system = render(readFileSync(agent.prompt_engineering.system, "utf8"), rendered);
  const user = render(readFileSync(agent.prompt_engineering.user, "utf8"), rendered);
  return { system, user };
}

/**
 * ACP has no separate "system message" parameter, so an agent's standing instructions are only
 * sent once, wrapped around its first user turn. Every later turn in the same session just
 * sends the user prompt: the agent already has the system instructions in its context.
 */
export function firstMessage(system: string, user: string): string {
  return `<system_instructions>\n${system}\n</system_instructions>\n\n${user}`;
}

/** Writes the exact prompt sent, before execution -- the audit copy. */
export function saveAudit(dir: string, name: string, text: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
