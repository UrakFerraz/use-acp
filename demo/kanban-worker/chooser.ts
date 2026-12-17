import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  KANBAN_ADW_IDS,
  type KanbanAdwId,
  type KanbanCard,
} from "../../backend/src/kanban/contract.ts";
import { ADWS } from "../software-factory-acp/adw-catalog.ts";
import { parseEnvelope } from "../software-factory-acp/json-extract.ts";
import { AcpMember } from "../teams-acp/acp-member.ts";
import { errorMessage } from "./factory-client.ts";

export interface AdwChoice {
  adw: KanbanAdwId;
  reason: string;
  confidence: "low" | "medium" | "high";
}

/** Picks the ADW for a card that has none. The worker only sees this, so tests use a fake. */
export interface AdwChooser {
  choose(card: KanbanCard): Promise<AdwChoice>;
}

export const choiceSchema = z.object({
  adw: z.enum(KANBAN_ADW_IDS),
  reason: z.string().trim().min(1).max(500),
  confidence: z.enum(["low", "medium", "high"]).default("medium"),
});

/**
 * When to pick what. The catalog says what each ADW does; these say which kind of task wants it,
 * in the order a task should be checked against them.
 */
const RULES = `- A question about the code, or "find where X lives", changes nothing: scout.
- Asks for a plan, spec or design only, nothing built yet: plan.
- Documentation of changes already made: document.
- Only lint/typecheck/test the code as it is, no change: quality.
- A one-line or trivial edit (rename, copy text, a config value): prompt.
- A small, contained code change: build_test when the task mentions tests, build otherwise.
- A real feature or fix that needs thought before coding: plan_build_test (the usual pick for code changes).
- Same, but the project also lints/typechecks and the change touches many files: plan_build_test_quality.
- The task says it needs a second pair of eyes or is risky (security, payments, data loss): build_review, or simple_sdlc when it is also large.
- A large feature that should end documented and reviewed: simple_sdlc.
- Create or adopt ONE design-system component (a section, block or UI piece styled by the design system, often with screenshots or references), designed from the repo's design guide, in a repo with \`.factory/playbooks/\`: ds_component. It brings its own roster.
- Build ONE landing page (a campaign or launch page, often from a screenshot), designed from the repo's design guide, adopting or building the sections it needs, its content as a CMS draft, in a repo with \`.factory/playbooks/\`: ds_landing. It brings its own roster.
- hello_world is a test of the factory itself (it writes hello.mjs in a scratch repo): never pick it for a real task.
- The launchpad site (a card whose folder is the launchpad clone), when the task is a change to the live site's content (a text, banner, image, button label, a page's copy), with no code: lp_content. It publishes at once in production.
- The launchpad site, a bug fix, layout adjustment or feature in its code: lp_change. A new design-system component there is ds_component, a new landing page ds_landing.
- The launchpad site, updating plugins, packages or dependencies, or a report on them: lp_deps.
- lp_release puts an already approved branch in production: only the card's "Aprovar e publicar" starts it. Never pick it for a task.
- lp_revert undoes a release: only the card's "Reverter" starts it. Never pick it for a task.
When unsure between two, take the one with more checks.`;

/** The question the chooser answers, built from the factory's own catalog */
export function choosePrompt(card: Pick<KanbanCard, "title" | "description" | "labels">): string {
  const catalog = ADWS.map((adw) => {
    const phases = adw.plannedPhases
      .filter((phase) => phase.kind !== "engineer" && !phase.optional)
      .map((phase) => phase.name)
      .join(" → ");
    return `- ${adw.id}: ${adw.description} Phases: ${phases || "none"}.`;
  }).join("\n");

  return `You route software tasks to an AI Developer Workflow (ADW) of a software factory. Pick the ONE ADW that fits this task best. Do not use any tools, do not read or change files, and do not start the task: only choose.

ADWs:
${catalog}

How to choose:
${RULES}

Task:
Title: ${card.title}
${card.labels.length > 0 ? `Labels: ${card.labels.join(", ")}\n` : ""}Description:
${card.description.trim() || "(none)"}

Reply with only this JSON object:
{"adw": "<one of: ${KANBAN_ADW_IDS.join(", ")}>", "reason": "<one sentence, why this ADW for this task>", "confidence": "low" | "medium" | "high"}`;
}

export const FIX_JSON_PROMPT = `That was not the JSON object asked for. Reply with only the JSON object: {"adw": "...", "reason": "...", "confidence": "..."}, with "adw" one of: ${KANBAN_ADW_IDS.join(", ")}.`;

export type ChoiceParse = { ok: true; choice: AdwChoice } | { ok: false; error: string };

export function parseChoice(text: string): ChoiceParse {
  const parsed = parseEnvelope(text, choiceSchema);
  return parsed.ok ? { ok: true, choice: parsed.value } : { ok: false, error: parsed.error };
}

/** What the card shows as the reason */
export function choiceReason(choice: AdwChoice): string {
  return `${choice.reason} (${choice.confidence} confidence)`;
}

/** The slice of an AcpMember the chooser uses: one session it asks, then closes */
export interface ChooserSession {
  ask(text: string): Promise<{ text: string }>;
  close(): void;
}

export interface AcpChooserOptions {
  wsUrl: string;
  /** e.g. "haiku" for a quicker, cheaper pick; the agent's default otherwise */
  model?: string;
  effort?: string;
  /** Where the chooser's session opens: an empty folder of its own, never the card's */
  cwd?: string;
  log?: (line: string) => void;
  /** Opens the session for one card (tests hand in a fake) */
  session?: (cardId: string, cwd: string) => ChooserSession;
}

/**
 * Asks an ACP agent (Claude Code through its hub, by default) to pick the ADW, in a short-lived
 * session per card, with one retry when the reply isn't the JSON asked for.
 *
 * The session opens in an empty folder of the chooser's own: the member approves any permission
 * request on its own, so it must never sit in the card's repository.
 */
export class AcpChooser implements AdwChooser {
  readonly #options: AcpChooserOptions;
  readonly #cwd: string;

  constructor(options: AcpChooserOptions) {
    this.#options = options;
    this.#cwd = options.cwd ?? join(tmpdir(), "kanban-chooser");
    mkdirSync(this.#cwd, { recursive: true });
  }

  async choose(card: KanbanCard): Promise<AdwChoice> {
    const { wsUrl, model, effort } = this.#options;
    const member =
      this.#options.session?.(card.id, this.#cwd) ??
      new AcpMember(
        `kanban-chooser:${card.id}`,
        wsUrl,
        this.#cwd,
        { model, effort },
        {
          logTag: "kanban-chooser",
        },
      );
    try {
      let reply = await member.ask(choosePrompt(card));
      let parsed = parseChoice(reply.text);
      if (!parsed.ok) {
        this.#options.log?.(
          `"${card.title}": chooser reply unusable (${parsed.error}), asking again`,
        );
        reply = await member.ask(FIX_JSON_PROMPT);
        parsed = parseChoice(reply.text);
      }
      if (!parsed.ok) throw new Error(`the chooser didn't answer with an ADW: ${parsed.error}`);
      return parsed.choice;
    } catch (error) {
      const message = errorMessage(error);
      if (/ECONNREFUSED|ENOTFOUND|socket hang up|Unexpected server response/i.test(message)) {
        throw new Error(`can't reach the ADW chooser at ${wsUrl} -- start its hub (${message})`);
      }
      throw new Error(message);
    } finally {
      member.close();
    }
  }
}
