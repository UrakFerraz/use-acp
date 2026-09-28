import type { z } from "zod";
import type { FactoryPhaseKind } from "../../../backend/src/contract.ts";
import type { RoleName } from "../adw-catalog.ts";
import { capture, asEnvelope as changesAsEnvelope } from "../changes.ts";
import {
  BuildOutput,
  type ChangesOutput,
  DocumentOutput,
  PlanOutput,
  ReviewOutput,
  ScoutOutput,
} from "../envelopes.ts";
import { artifactsExist, diffMatchesClaims, filesNonEmpty, verdictConsistent } from "../gates.ts";
import { asEnvelope as qualityAsEnvelope, runTests } from "../quality.ts";
import type { Run } from "../runner.ts";

/** Which FactoryPhaseKind a role's own work is reported under, for the `prompt` ADW's one phase. */
export function kindForRole(role: RoleName): FactoryPhaseKind {
  switch (role) {
    case "planner":
      return "plan";
    case "builder":
      return "build";
    case "scout":
      return "scout";
    case "reviewer":
      return "review";
    case "documenter":
      return "document";
    default:
      return role satisfies never;
  }
}

export type Envelope<S extends z.ZodType> = z.infer<S>;

export function scoutStep(run: Run, userPrompt: string): Promise<Envelope<typeof ScoutOutput>> {
  return run.phase(
    {
      name: "scout",
      kind: "scout",
      description: "Finds and reports where things live in the codebase",
    },
    (ph) =>
      ph.call({
        role: "scout",
        purpose: "Find and report where things live",
        output: { name: "scout", schema: ScoutOutput },
        prompt: userPrompt,
        gates: [artifactsExist],
      }),
  );
}

export function planStep(
  run: Run,
  userPrompt: string,
  previousEnvelope?: unknown,
): Promise<Envelope<typeof PlanOutput>> {
  return run.phase(
    {
      name: "plan",
      kind: "plan",
      description: "Turns the request into a plan the builder can implement",
    },
    (ph) =>
      ph.call({
        role: "planner",
        purpose: "Write an implementable plan",
        output: { name: "plan", schema: PlanOutput },
        prompt: userPrompt,
        previousEnvelope,
        gates: [artifactsExist, filesNonEmpty],
      }),
  );
}

export function buildStep(
  run: Run,
  userPrompt: string,
  previousEnvelope?: unknown,
  name = "build",
  description = "Implements the plan exactly as written",
): Promise<Envelope<typeof BuildOutput>> {
  return run.phase({ name, kind: "build", description }, (ph) =>
    ph.call({
      role: "builder",
      purpose: "Implement the plan",
      output: { name: "build", schema: BuildOutput },
      prompt: userPrompt,
      previousEnvelope,
      gates: [diffMatchesClaims],
      retries: 1,
    }),
  );
}

export function fixStep(
  run: Run,
  name: string,
  userPrompt: string,
  previousEnvelope: unknown,
): Promise<Envelope<typeof BuildOutput>> {
  return buildStep(
    run,
    userPrompt,
    previousEnvelope,
    name,
    "Fixes the failing tests reported by the previous test run",
  );
}

export function reviewStep(
  run: Run,
  name: string,
  userPrompt: string,
  previousEnvelope?: unknown,
): Promise<Envelope<typeof ReviewOutput>> {
  return run.phase(
    { name, kind: "review", description: "Confirms what was built is what was asked for" },
    (ph) =>
      ph.call({
        role: "reviewer",
        purpose: "Review the build against the plan",
        output: { name: "review", schema: ReviewOutput },
        prompt: userPrompt,
        previousEnvelope,
        gates: [verdictConsistent],
      }),
  );
}

export function reviseStep(
  run: Run,
  name: string,
  userPrompt: string,
  previousEnvelope?: unknown,
): Promise<Envelope<typeof BuildOutput>> {
  return buildStep(
    run,
    userPrompt,
    previousEnvelope,
    name,
    "Revises the build to address the reviewer's findings",
  );
}

export function documentStep(
  run: Run,
  userPrompt: string,
  previousEnvelope?: unknown,
): Promise<Envelope<typeof DocumentOutput>> {
  return run.phase(
    { name: "document", kind: "document", description: "Writes up the change from the diff" },
    (ph) =>
      ph.call({
        role: "documenter",
        purpose: "Document the change",
        output: { name: "document", schema: DocumentOutput },
        prompt: userPrompt,
        previousEnvelope,
        gates: [artifactsExist],
      }),
  );
}

/** Runs the workspace's tests as one "code" phase (no agent involved), returning the VerifyOutput shape. */
export function testStep(run: Run, name: string): Promise<ReturnType<typeof qualityAsEnvelope>> {
  return run.phase(
    { name, kind: "test", description: "Runs the workspace test suite and reports pass/fail" },
    async (ph) => {
      const result = await runTests({
        workspace: run.workspace,
        sessionDir: run.sessionDir,
        signal: run.signal,
      });
      const envelope = qualityAsEnvelope(result, name);
      ph.log({ type: "gate", message: envelope.summary, attributes: { passed: envelope.passed } });
      return envelope;
    },
  );
}

/** Captures the diff since `baseCommit` as one "code" phase, for the documenter to work from. */
export function changesStep(run: Run, baseCommit: string): Promise<Envelope<typeof ChangesOutput>> {
  return run.phase(
    {
      name: "capture_changes",
      kind: "changes",
      description: "Captures the diff for the documenter to work from",
    },
    async () => {
      const changeset = await capture(run.git, run.sessionDir, { base: baseCommit });
      return changesAsEnvelope(changeset, "captured for documentation");
    },
  );
}

/** Commits every path touched so far as one "commit" phase. A no-op commit still counts as a phase. */
export function commitStep(run: Run, name: string, message: string): Promise<string | undefined> {
  return run.phase(
    {
      name,
      kind: "commit",
      description: `Commits the paths touched so far: ${message.slice(0, 80)}`,
    },
    (ph) => run.commit(ph, message),
  );
}

/** `commit_message` from an envelope, falling back to a summary-derived message when the agent gave none. */
export function commitMessage(
  adwId: string,
  envelope: { commit_message?: string; summary: string },
): string {
  return envelope.commit_message ?? `factory(${adwId}): ${envelope.summary}`;
}
