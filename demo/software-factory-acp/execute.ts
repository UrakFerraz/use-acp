import { join } from "node:path";
import type { z } from "zod";
import type { RoleName } from "./adw-catalog.ts";
import { fieldNames } from "./envelopes.ts";
import { type Gate, GateReport } from "./gates.ts";
import { parseEnvelope } from "./json-extract.ts";
import { enforce, snapshot } from "./permissions.ts";
import { firstMessage, loadRolePrompts, saveAudit } from "./prompts.ts";
import type { PhaseHandle, Run } from "./runner.ts";

/** Up to two JSON-fix corrections per send before giving up on getting a parseable envelope. */
export const JSON_FIX_ATTEMPTS = 2;

export class GateFailure extends Error {
  violations: string[];
  constructor(message: string, violations: string[]) {
    super(message);
    this.name = "GateFailure";
    this.violations = violations;
  }
}

export class CancelledError extends Error {
  constructor(message = "cancelled") {
    super(message);
    this.name = "CancelledError";
  }
}

export interface AgentCallSpec<T> {
  role: RoleName;
  /** Shown in the agent_start trace event, so a human reading the trace knows why this ran. */
  purpose: string;
  output: { name: string; schema: z.ZodType<T> };
  /** The user-facing request text this call renders into its role's user.md template. */
  prompt: string;
  /** Fed into the user.md template as {{previous_envelope}} (JSON.stringify'd), when given. */
  previousEnvelope?: unknown;
  gates?: Gate[];
  /** Total gate attempts is retries + 1. Omitted/0 means exactly one attempt. */
  retries?: number;
}

function checkCancelled(run: Run): void {
  if (run.signal?.aborted) throw new CancelledError();
}

function jsonFixPrompt(schema: z.ZodType, error: string): string {
  const fields = fieldNames(schema as z.ZodObject).join(", ");
  return [
    "Your last reply did not contain a valid JSON envelope.",
    `Problem: ${error}`,
    `Reply again with ONLY a single fenced \`\`\`json code block containing an object with these top-level keys: ${fields}.`,
  ].join("\n");
}

function gateCorrectionPrompt(violations: string[]): string {
  return [
    "Your envelope's claims didn't hold up against automated checks:",
    ...violations.map((v) => `- ${v}`),
    "Fix the underlying problem (not just the envelope), then reply again with ONLY a single fenced ```json code block for your envelope.",
  ].join("\n");
}

function gateReportRows(report: GateReport) {
  return report.checks.map((c) => ({ name: c.item, passed: c.ok, message: c.note || null }));
}

interface ObtainCtx<T> {
  run: Run;
  ph: PhaseHandle;
  role: RoleName;
  schema: z.ZodType<T>;
  outputName: string;
}

/**
 * Sends `initialMessage` to the role's member and keeps correcting (up to JSON_FIX_ATTEMPTS
 * times) until the reply parses as a valid envelope, persisting an invalid-envelope trace row
 * for each failed attempt. Shared by the first send and by every gate-correction resend, since
 * both need the same "keep the JSON honest" loop against the same member/session.
 */
async function obtainValidEnvelope<T>(
  ctx: ObtainCtx<T>,
  initialMessage: string,
): Promise<{ envelope: T; raw: string }> {
  const member = ctx.run.members.get(ctx.role);
  const tracker = ctx.run.trackerFor(ctx.role);
  let message = initialMessage;

  for (let attempt = 1; ; attempt++) {
    checkCancelled(ctx.run);
    const reply = await member.ask(message, undefined, undefined);
    if (reply.stopReason === "cancelled") throw new CancelledError();
    checkCancelled(ctx.run);

    // Drain whatever tool calls the member ran while answering, so the swimlane shows them.
    for (const span of tracker.drain()) {
      ctx.run.tracer.event({
        type: "tool_call",
        phase_id: ctx.ph.phase.phaseId,
        role: ctx.role,
        message: span.label,
        payload: {
          toolCallId: span.toolCallId,
          args: span.args,
          resultSnippet: span.resultSnippet,
          ok: span.ok,
          durationMs: span.endedAt - span.startedAt,
        },
      });
    }

    const parsed = parseEnvelope(reply.text, ctx.schema);
    if (parsed.ok) return { envelope: parsed.value, raw: reply.text };

    ctx.run.tracer.envelope({
      phase_id: ctx.ph.phase.phaseId,
      role: ctx.role,
      attempt,
      valid: false,
      raw: reply.text,
      data: {},
      errors: [parsed.error],
    });
    ctx.run.tracer.event({
      type: "fix_attempt",
      phase_id: ctx.ph.phase.phaseId,
      role: ctx.role,
      message: parsed.error,
    });

    if (attempt > JSON_FIX_ATTEMPTS) {
      throw new Error(
        `role "${ctx.role}" never returned a valid ${ctx.outputName} envelope after ${attempt} attempt(s): ${parsed.error}`,
      );
    }
    message = jsonFixPrompt(ctx.schema, parsed.error);
  }
}

/**
 * Port of SSSF's `agents.execute`: renders a role's prompts, sends them (wrapping the system
 * instructions around the FIRST send for that role in the run, since ACP has no system-message
 * parameter), keeps correcting until the reply parses, runs the call's gates with a bounded
 * correction loop, enforces the role's write permissions no matter how any of that went, and
 * persists the final envelope. Throws if the envelope itself reports `status: "fail"`.
 */
export async function executeAgentCall<T>(
  run: Run,
  ph: PhaseHandle,
  call: AgentCallSpec<T>,
): Promise<T> {
  checkCancelled(run);
  const roleSpec = run.roster.roles[call.role];
  if (!roleSpec) throw new Error(`no role "${call.role}" configured for this roster`);

  const auditDir = join(run.sessionDir, call.role, "prompts", ph.phase.phaseId);
  const { system, user } = loadRolePrompts(roleSpec, {
    prompt: call.prompt,
    previous_envelope: call.previousEnvelope ? JSON.stringify(call.previousEnvelope, null, 2) : "",
    context_handoff_dir: join(run.sessionDir, "context_handoff"),
    adw_id: run.adwId,
  });
  saveAudit(auditDir, "system.md", system);
  saveAudit(auditDir, "user.md", user);

  run.tracer.agent({
    id: `${run.adwId}:${call.role}`,
    role: call.role,
    agent_id: roleSpec.agentId,
    ws_url: roleSpec.wsUrl,
    model: roleSpec.model ?? null,
    effort: roleSpec.effort ?? null,
    acp_session_id: run.members.get(call.role).sessionId ?? null,
    status: "active",
    started_at: new Date().toISOString(),
  });
  run.tracer.event({
    type: "agent_start",
    phase_id: ph.phase.phaseId,
    role: call.role,
    message: call.purpose,
    payload: {
      agentId: roleSpec.agentId,
      model: roleSpec.model,
      effort: roleSpec.effort,
      color: roleSpec.color,
      purpose: call.purpose,
      writes: roleSpec.writes,
      promptPreview: user.slice(0, 500),
    },
  });

  const before = await snapshot(run.git, run.workspace);
  const ctx: ObtainCtx<T> = {
    run,
    ph,
    role: call.role,
    schema: call.output.schema,
    outputName: call.output.name,
  };

  let envelope: T | undefined;
  try {
    const firstSend = run.isFirstSendFor(call.role);
    const initial = firstSend ? firstMessage(system, user) : user;
    const first = await obtainValidEnvelope(ctx, initial);
    run.markSent(call.role);
    envelope = first.envelope;

    const gateAttempts = (call.retries ?? 0) + 1;
    for (let attempt = 1; attempt <= gateAttempts; attempt++) {
      checkCancelled(run);
      const report = await runGates(call.gates ?? [], envelope as Record<string, unknown>, {
        workspace: run.workspace,
      });
      run.tracer.gate({
        phase_id: ph.phase.phaseId,
        attempt,
        passed: report.passed,
        checks: gateReportRows(report),
      });
      run.tracer.event({
        type: "gate",
        phase_id: ph.phase.phaseId,
        message: report.passed ? "passed" : `failed: ${report.violations.join("; ")}`,
        payload: { attempt, passed: report.passed, violations: report.violations },
      });
      if (report.passed) break;
      if (attempt === gateAttempts) {
        throw new GateFailure(
          `role "${call.role}" failed its gates after ${gateAttempts} attempt(s): ${report.violations.join("; ")}`,
          report.violations,
        );
      }
      const retried = await obtainValidEnvelope(ctx, gateCorrectionPrompt(report.violations));
      envelope = retried.envelope;
    }
  } finally {
    // Runs no matter how the try block went (success, gate failure, cancellation, parse
    // exhaustion): a PermissionBreach here replaces whatever error was in flight, since an
    // unauthorized write fails the phase outright and is never retried.
    const touched = await enforce(run.git, roleSpec, run.roster, before);
    run.recordTouched(touched);
  }

  const finished = envelope as T & {
    status?: string;
    summary?: string;
    notes_for_next_agent?: string;
  };
  saveAudit(
    join(run.sessionDir, call.role, ph.phase.phaseId),
    "envelope.json",
    JSON.stringify(envelope, null, 2),
  );
  run.tracer.envelope({
    phase_id: ph.phase.phaseId,
    role: call.role,
    valid: true,
    raw: null,
    data: envelope as Record<string, unknown>,
    errors: null,
  });

  if (finished.notes_for_next_agent) {
    run.tracer.event({
      type: "log",
      phase_id: ph.phase.phaseId,
      role: call.role,
      message: "handoff",
      payload: { notes_for_next_agent: finished.notes_for_next_agent },
    });
  }
  const member = run.members.get(call.role);
  run.tracer.event({
    type: "agent_end",
    phase_id: ph.phase.phaseId,
    role: call.role,
    message: finished.summary ?? "",
    payload: {
      status: finished.status,
      ...(member.lastContext ? { lastContext: member.lastContext } : {}),
    },
  });

  if (finished.status === "fail") {
    throw new Error(
      `role "${call.role}" reported failure: ${finished.summary ?? "no summary given"}`,
    );
  }

  return envelope as T;
}

/** Runs every gate in sequence, merging their reports into one (a gate list of length 0 always passes). */
async function runGates(
  gates: Gate[],
  envelope: Record<string, unknown>,
  ctx: { workspace: string },
): Promise<GateReport> {
  const merged = new GateReport();
  for (const gate of gates) {
    const report = await gate.run(envelope, ctx);
    for (const check of report.checks)
      merged.check(`${gate.name}:${check.item}`, check.ok, check.note);
  }
  return merged;
}
