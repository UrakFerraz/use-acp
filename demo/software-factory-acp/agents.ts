import { join } from "node:path";
import type { z } from "zod";
import { formatAttachments } from "./attachments.ts";
import { resolveAgent, wsUrlFor } from "./config.ts";
import { fieldNames, type OutputType, UsageBreakdown } from "./data-types.ts";
import { AgentTimeoutError, BlockedError } from "./errors.ts";
import type { Gate } from "./gates.ts";
import { parseEnvelope } from "./json-extract.ts";
import { enforce, PermissionBreach, snapshot } from "./permissions.ts";
import { firstMessage, loadAgentPrompts, saveAudit } from "./prompts.ts";
import { CancelledError, type Phase, type Run } from "./runner.ts";

/**
 * Agent execution (upstream's agents.execute). Every agent call parses against a concrete output
 * type; parse failures and gate violations re-prompt the SAME session with a correction --
 * context intact, bounded retries. Agent proposes, code disposes.
 */

/** Continue-with-correction attempts for malformed JSON */
export const JSON_FIX_ATTEMPTS = 2;
/** How much of an invalid reply the trace keeps */
const RAW_TAIL_CHARS = 2000;

/** Longest single item (a parse error, a violation) a correction repeats back to the agent */
const CORRECTION_ITEM_CHARS = 200;
/** Most violations a correction lists; the rest are counted, not spelled out */
const CORRECTION_MAX_ITEMS = 8;

const clip = (text: string) =>
  text.length > CORRECTION_ITEM_CHARS ? `${text.slice(0, CORRECTION_ITEM_CHARS - 1)}…` : text;

/** Upstream's JSON-fix correction, with the parse error clipped so a bad reply can't bloat it. */
export function jsonFixPrompt(error: string, fields: string[]): string {
  return (
    `Your response was not valid JSON for the required structure (${clip(error)}). ` +
    `Respond again with ONLY a JSON object with these fields: ${fields.join(", ")}. ` +
    "No prose, no code fences."
  );
}

/** Upstream's gate correction, listing at most CORRECTION_MAX_ITEMS clipped violations. */
export function gateCorrectionPrompt(violations: string[]): string {
  const shown = violations.slice(0, CORRECTION_MAX_ITEMS).map(clip);
  const more = violations.length - shown.length;
  return (
    `Your previous response failed validation:\n- ${shown.join("\n- ")}` +
    (more > 0 ? `\n- (+${more} more)` : "") +
    "\n\nFix these problems, then re-emit ONLY your Report JSON."
  );
}

/** An error's first line, short enough to ride inside a one-line message. */
function causeOf(error: unknown): string {
  const line = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 59)}…` : line || "no answer";
}

export class GateFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GateFailure";
  }
}

/** One agent invocation: prompt in, typed envelope out, gates verified. */
export interface AgentCall<S extends z.ZodObject = z.ZodObject> {
  output: OutputType<S>;
  prompt: string;
  /** The envelope handed on from the previous phase, rendered as {{previous_envelope}} */
  previous?: object | null;
  gates?: Gate[];
  /**
   * More `{{key}}` values for this call's prompts, such as `workflow` for a role that serves two
   * ADWs. They never replace the standard ones (prompt, previous_envelope, ...).
   */
  vars?: Record<string, string>;
  /**
   * How long each send may wait for the agent's answer. When it runs out the member is asked to
   * cancel and the call throws AgentTimeoutError, which a caller with a fallback can catch.
   */
  timeoutMs?: number;
}

/** `pending`, unless it takes longer than `ms`: then the member is cancelled and the call fails. */
async function within<T>(
  pending: Promise<T>,
  ms: number | undefined,
  member: { cancel(): Promise<void> },
  who: string,
): Promise<T> {
  if (!ms) return pending;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const took = ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`;
      reject(new AgentTimeoutError(`${who} didn't answer within ${took}`));
    }, ms);
  });
  try {
    return await Promise.race([pending, expired]);
  } catch (error) {
    if (error instanceof AgentTimeoutError) {
      // The abandoned turn ends as "cancelled" (or fails); nobody waits for it any more
      pending.catch(() => {});
      await member.cancel().catch(() => {});
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One agent call: render prompts -> send -> typed parse -> gates -> permissions -> envelope.
 * The phase's owner names the agent; its config decides the prompts, model and write scope.
 */
export async function executeAgentCall<S extends z.ZodObject>(
  run: Run,
  phase: Phase,
  call: AgentCall<S>,
): Promise<z.infer<S>> {
  run.checkCancelled();
  const agent = resolveAgent(run.cfg, phase.params.owner);
  const agentDir = join(run.sessionDir, agent.name);
  const member = run.members.get(agent.name);

  const { system, user } = loadAgentPrompts(agent, {
    ...call.vars,
    prompt: call.prompt,
    previous_envelope: call.previous ? JSON.stringify(call.previous, null, 2) : "(none)",
    context_handoff_dir: run.contextHandoffDir,
    attachments: formatAttachments(run.attachments),
    design_guide: run.cfg.design?.guide ?? "(none)",
  });
  saveAudit(join(agentDir, "prompts"), "system.md", system);
  saveAudit(join(agentDir, "prompts"), "user.md", user);
  run.tracer.prompt({
    phase_id: phase.phaseId,
    agent: agent.name,
    system_prompt: system,
    user_prompt: user,
  });

  run.tracer.event({
    type: "agent_start",
    phase_id: phase.phaseId,
    name: agent.name,
    payload: {
      coding_agent: agent.coding_agent,
      model: agent.model ?? null,
      thinking: agent.thinking,
      color: agent.color,
      session_id: member.sessionId ?? null,
      purpose: agent.purpose,
      tools: agent.tools,
      harness_engineering: agent.harness_engineering,
      writes: agent.writes,
    },
  });
  run.activate(agent.name, phase);
  run.activity(phase, `${agent.name} on ${agent.coding_agent}`);

  // Parse retries and gate corrections re-enter the SAME session, so its context occupancy is
  // whatever the last send left; spend is the opposite: every send costs, so it accumulates.
  const spent = new UsageBreakdown();
  /** Every tool call the agent made in this phase, for gates that check how it worked */
  const toolCalls: string[] = [];
  const send = async (text: string): Promise<string> => {
    run.checkCancelled();
    const first = run.isFirstSendFor(agent.name);
    const costBefore = member.lastCost ?? 0;
    const neverConnected = !member.started;
    let reply: Awaited<ReturnType<typeof member.ask>>;
    try {
      reply = await within(
        member.ask(first ? firstMessage(system, user) : text),
        call.timeoutMs,
        member,
        agent.name,
      );
    } catch (error) {
      if (error instanceof AgentTimeoutError) throw error;
      // A member that never got a session up means its bridge isn't there: the user has to
      // start it, and no retry here will change that.
      if (neverConnected && !run.signal?.aborted) {
        throw new BlockedError(
          `${agent.name}: can't reach ${agent.coding_agent} at ${wsUrlFor(agent.coding_agent) ?? "its websocket"} (${causeOf(error)}) -- start its bridge, then retry`,
        );
      }
      throw error;
    }
    run.markSent(agent.name);
    toolCalls.push(...reply.toolCalls);
    if (reply.stopReason === "cancelled") throw new CancelledError();
    const cost = Math.max(0, (member.lastCost ?? costBefore) - costBefore);
    spent.addTurn(reply.usage, cost);
    run.addUsage(reply.usage?.totalTokens ?? 0, cost);
    run.observability?.agentSend({
      adwId: run.adwId,
      phaseId: phase.phaseId,
      n: run.nextSend(phase.phaseId, agent.name),
      attempt: phase.attempt,
      acpSessionId: run.acpSessionId,
      agent,
      member,
      reply,
      endedAt: new Date(),
    });
    run.checkCancelled();
    return reply.text;
  };

  const persistEnvelope = (
    envelope: z.infer<S> | null,
    attempt: number,
    raw: string | null,
  ): void => {
    run.tracer.envelope({
      phase_id: phase.phaseId,
      agent: agent.name,
      output_type: call.output.name,
      payload: envelope as Record<string, unknown> | null,
      raw: raw === null ? null : raw.slice(-RAW_TAIL_CHARS),
      valid: envelope !== null,
      attempt,
    });
  };

  /** Parses the reply against the output type; on failure, corrects the SAME session (bounded). */
  const parseWithRetries = async (
    text: string,
  ): Promise<{ envelope: z.infer<S>; attempt: number }> => {
    let reply = text;
    for (let attempt = 1; ; attempt++) {
      const parsed = parseEnvelope(reply, call.output.schema);
      if (parsed.ok) return { envelope: parsed.value, attempt };
      persistEnvelope(null, attempt, reply);
      if (attempt > JSON_FIX_ATTEMPTS) {
        throw new Error(
          `${agent.name} never produced valid ${call.output.name} JSON: ${parsed.error}`,
        );
      }
      run.activity(phase, `fixing JSON reply ${attempt}/${JSON_FIX_ATTEMPTS}`);
      reply = await send(jsonFixPrompt(parsed.error, fieldNames(call.output)));
    }
  };

  // What the tree looked like before this agent got its hands on it. Every send in this phase
  // -- first prompt, JSON retries, gate corrections -- is measured against this one baseline.
  const enforceCtx = {
    git: run.git,
    workspace: run.workspace,
    protectedFiles: run.cfg.defaults.protected_files,
    alwaysWritable: [
      `${run.cfg.defaults.data_dir.replace(/\/+$/, "")}/`,
      ...run.cfg.defaults.tool_output,
    ],
  };
  const before = await snapshot(run.git, run.workspace);

  let envelope: z.infer<S>;
  let attempt: number;
  try {
    ({ envelope, attempt } = await parseWithRetries(await send(user)));

    // Claim gates -- violations flow back into the SAME session as corrections.
    const retries = phase.params.retries;
    for (let gateAttempt = 1; gateAttempt <= Math.max(1, retries + 1); gateAttempt++) {
      const violations: string[] = [];
      const failedGates: string[] = [];
      for (const gate of call.gates ?? []) {
        const report = await gate.run(envelope as Record<string, unknown>, {
          workspace: run.workspace,
          toolCalls,
        });
        const found = report.violations;
        run.tracer.gate({
          phase_id: phase.phaseId,
          attempt: gateAttempt,
          gate: gate.name,
          passed: report.passed,
          violations: found,
          checks: report.checks,
        });
        run.tracer.event({
          type: found.length ? "gate_fail" : "gate_pass",
          phase_id: phase.phaseId,
          name: gate.name,
          payload: { attempt: gateAttempt, violations: found, checks: report.checks },
        });
        violations.push(...found);
        if (found.length) failedGates.push(gate.name);
      }
      if (violations.length === 0) break;
      if (gateAttempt > retries) {
        throw new GateFailure(
          `${agent.name} failed gates after ${gateAttempt} attempt(s):\n- ${violations.join("\n- ")}`,
        );
      }
      phase.attempt = gateAttempt;
      run.updatePhase(phase);
      run.activity(
        phase,
        `gate ${failedGates.join(", ")} ✗ → attempt ${gateAttempt + 1}/${retries + 1}`,
      );
      ({ envelope, attempt } = await parseWithRetries(
        await send(gateCorrectionPrompt(violations)),
      ));
    }
  } finally {
    run.deactivate(agent.name);
    // Permission is checked however the sends went: an agent that wrote where it was not allowed
    // is rolled back even when its phase is already failing. A breach replaces the error in flight,
    // since an unauthorized write can never be retried away.
    try {
      const touched = (await enforce(enforceCtx, agent, before)).filter(
        (path) => !run.isToolOutput(path),
      );
      run.recordTouched(touched);
      if (touched.length > 0) {
        run.tracer.event({
          type: "log",
          phase_id: phase.phaseId,
          name: "paths_touched",
          payload: { agent: agent.name, paths: touched },
        });
      }
    } catch (error) {
      if (error instanceof PermissionBreach) {
        run.tracer.event({
          type: "error",
          phase_id: phase.phaseId,
          name: "permission_breach",
          payload: {
            agent: agent.name,
            error: error.message,
            writes: agent.writes,
            protected_files: run.cfg.defaults.protected_files,
          },
        });
      }
      // biome-ignore lint/correctness/noUnsafeFinally: a breach must replace the error in flight
      throw error;
    }
  }

  persistEnvelope(envelope, attempt, null);
  saveAudit(
    agentDir,
    "envelope.json",
    JSON.stringify(
      {
        agent_name: agent.name,
        purpose: agent.purpose,
        output_type: call.output.name,
        attempt,
        ...envelope,
      },
      null,
      2,
    ),
  );
  const context = member.lastContext;
  run.tracer.agentSession({
    agent: agent.name,
    coding_agent: agent.coding_agent,
    model: agent.model ?? null,
    thinking: agent.thinking,
    color: agent.color,
    purpose: agent.purpose,
    session_id: member.sessionId ?? null,
    context_tokens: context?.used ?? null,
    context_window: context?.size ?? null,
    last_used_at: new Date().toISOString(),
  });
  const finished = envelope as { status: string; summary: string; artifacts: string[] };
  run.tracer.event({
    type: "handoff",
    phase_id: phase.phaseId,
    name: agent.name,
    payload: { artifacts: finished.artifacts, summary: finished.summary },
  });
  run.tracer.event({
    type: "agent_end",
    phase_id: phase.phaseId,
    name: agent.name,
    // Phase totals, not the last send's: a retried phase paid for every attempt.
    tokens: spent.total_tokens,
    payload: {
      cost: spent.total_cost,
      usage: spent.toJSON(),
      context_tokens: context?.used ?? null,
      context_window: context?.size ?? null,
    },
  });
  phase.summary = finished.summary;
  if (finished.status !== "success") {
    throw new Error(`${agent.name} reported status="${finished.status}": ${finished.summary}`);
  }
  return envelope;
}
