import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RoleSpec } from "./roster.ts";

export interface PromptVars {
  prompt: string;
  previous_envelope: string;
  context_handoff_dir: string;
  adw_id: string;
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

/** Reads a role's system/user prompt files off disk and renders them against this run's vars. */
export function loadRolePrompts(
  role: RoleSpec,
  vars: PromptVars,
): { system: string; user: string } {
  const rendered: Record<string, string> = { ...vars };
  const system = render(readFileSync(role.prompts.system, "utf8"), rendered);
  const user = render(readFileSync(role.prompts.user, "utf8"), rendered);
  return { system, user };
}

/**
 * ACP has no separate "system message" parameter, so a role's standing instructions are only
 * sent once, wrapped around its first user turn. Every later turn in the same session just
 * sends the user prompt: the agent already has the system instructions in its context.
 */
export function firstMessage(system: string, user: string): string {
  return `<system_instructions>\n${system}\n</system_instructions>\n\n${user}`;
}

/** Writes an audit copy of a rendered prompt/envelope, creating the directory if needed. */
export function saveAudit(dir: string, name: string, text: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
