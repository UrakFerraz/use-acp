import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Usage } from "@agentclientprotocol/sdk";
import { tool } from "@langchain/core/tools";
import { createDeepAgent, type DeepAgent, FilesystemBackend } from "deepagents";
import * as z from "zod";
import { AcpMember, type MemberReply } from "./acp-member.ts";
import { createSupervisorModel } from "./config.ts";
import { geoTools } from "./geo.ts";
import {
  type MemberSpec,
  membersOf,
  memberTask,
  notePath,
  systemPrompt,
  type TeamSpec,
  toolNameFor,
} from "./teams.ts";
import type { MemberContext } from "./turn-usage.ts";

/** What one delegated task cost. Tokens are optional; the duration always exists. */
export interface MemberSpend extends MemberContext {
  usage?: Usage;
  durationMs: number;
}

/** What the member's own ACP session says about itself, for the usage breakdown. */
function memberContext(client: AcpMember): MemberContext {
  const amount = client.lastCost;
  return {
    sessionId: client.sessionId,
    wsUrl: client.wsUrl,
    model: client.running.model ?? client.preferences.model,
    effort: client.running.effort ?? client.preferences.effort,
    context: client.lastContext,
    cost: amount === undefined ? undefined : { amount, currency: client.lastCostCurrency ?? "USD" },
  };
}

/** Reported while a member works, so the ACP server can stream the delegation. */
export interface TeamEvents {
  onMemberStart?: (member: MemberSpec, task: string) => void;
  onMemberText?: (member: MemberSpec, text: string) => void;
  /** A tool the member itself ran, as it starts */
  onMemberToolCall?: (member: MemberSpec, title: string) => void;
  onMemberDone?: (member: MemberSpec, reply: string, note: string) => void;
  onMemberFailed?: (member: MemberSpec, message: string, note: string) => void;
  /** What one delegated task cost, once the member has answered or failed */
  onMemberSpend?: (member: MemberSpec, spend: MemberSpend) => void;
  /** A report the team saved into the workspace */
  onReport?: (path: string) => void;
}

/**
 * One team at work: a deep agent supervising the running ACP agents.
 *
 * Everyone shares one directory. The supervisor reaches it through its filesystem tools and
 * the member tools write each answer into it, so a later task can read what an earlier one
 * found — the shared memory a team needs.
 */
export class Team {
  readonly spec: TeamSpec;
  readonly notesDir: string;
  readonly agent: DeepAgent;
  #members = new Map<string, AcpMember>();
  #noteCount = new Map<string, number>();

  constructor(spec: TeamSpec, workspace: string, notesDir: string, events: TeamEvents = {}) {
    this.spec = spec;
    this.notesDir = notesDir;
    mkdirSync(notesDir, { recursive: true });

    const members = membersOf(spec);
    const tools = [
      ...members.map((member) => this.#memberTool(member, workspace, events)),
      // A GEO team also scores deterministically and saves its report in the workspace
      ...(spec.geo ? geoTools(workspace, (path) => events.onReport?.(path)) : []),
    ];
    this.agent = createDeepAgent({
      model: createSupervisorModel(),
      tools,
      // virtualMode keeps the supervisor inside the notes directory; without it, absolute
      // paths reach the whole disk. Members work in the repository themselves.
      backend: new FilesystemBackend({ rootDir: notesDir, virtualMode: true }),
      systemPrompt: systemPrompt(spec, members),
    });
  }

  #memberTool(member: MemberSpec, workspace: string, events: TeamEvents) {
    return tool(
      async ({ task }: { task: string }) => {
        let client = this.#members.get(member.id);
        if (!client) {
          client = new AcpMember(
            member.id,
            member.wsUrl,
            workspace,
            { model: member.model, effort: member.effort },
            { guard: { origin: "agents-teams", label: member.id } },
          );
          this.#members.set(member.id, client);
        }
        events.onMemberStart?.(member, task);
        const started = Date.now();
        let reply: MemberReply;
        try {
          reply = await client.ask(
            memberTask(member, task),
            (text) => events.onMemberText?.(member, text),
            (title) => events.onMemberToolCall?.(member, title),
          );
        } catch (error) {
          // One teammate failing (a rate limit, a dropped agent) must not lose the rest of
          // the team's work: report it and let the supervisor carry on without it.
          events.onMemberSpend?.(member, {
            ...memberContext(client),
            durationMs: Date.now() - started,
          });
          const message = error instanceof Error ? error.message : String(error);
          client.close();
          this.#members.delete(member.id);
          const failure = this.#fileNote(member, task, `FAILED: ${message}`, []);
          events.onMemberFailed?.(member, message, failure);
          return `${member.name} could not finish: ${message}. Continue without it, and say so in your answer. [filed in ${failure}]`;
        }

        events.onMemberSpend?.(member, {
          ...memberContext(client),
          usage: reply.usage,
          durationMs: reply.durationMs,
        });
        const note = this.#fileNote(member, task, reply.text, reply.toolCalls);
        events.onMemberDone?.(member, reply.text, note);

        return `${reply.text.trim() || "(no answer)"}\n\n[filed in ${note}]`;
      },
      {
        name: toolNameFor(member.id),
        description: `Delegate one task to ${member.name}. ${member.description} It cannot see this conversation, so state the task in full.`,
        schema: z.object({
          task: z.string().describe("The complete task, with all context the teammate needs"),
        }),
      },
    );
  }

  /** Files one answer in the shared notes, and returns the path the supervisor can read. */
  #fileNote(member: MemberSpec, task: string, answer: string, toolCalls: string[]): string {
    const index = (this.#noteCount.get(member.id) ?? 0) + 1;
    this.#noteCount.set(member.id, index);
    const note = notePath(member.id, index);
    const body = [
      `# ${member.name} — task ${index}`,
      "",
      `## Task\n${task}`,
      "",
      `## Answer\n${answer.trim() || "(no answer)"}`,
      toolCalls.length > 0 ? `\n## What it ran\n- ${toolCalls.join("\n- ")}` : "",
    ].join("\n");
    const file = join(this.notesDir, note);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    return note;
  }

  async cancel(): Promise<void> {
    await Promise.all([...this.#members.values()].map((m) => m.cancel().catch(() => {})));
  }

  close(): void {
    for (const member of this.#members.values()) member.close();
    this.#members.clear();
  }
}
