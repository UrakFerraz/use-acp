import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tool } from "@langchain/core/tools";
import { createDeepAgent, type DeepAgent, FilesystemBackend } from "deepagents";
import * as z from "zod";
import { AcpMember } from "./acp-member.ts";
import { createSupervisorModel } from "./config.ts";
import {
  type MemberSpec,
  membersOf,
  notePath,
  systemPrompt,
  type TeamSpec,
  toolNameFor,
} from "./teams.ts";

/** Reported while a member works, so the ACP server can stream the delegation. */
export interface TeamEvents {
  onMemberStart?: (member: MemberSpec, task: string) => void;
  onMemberText?: (member: MemberSpec, text: string) => void;
  onMemberDone?: (member: MemberSpec, reply: string, note: string) => void;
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
    const tools = members.map((member) => this.#memberTool(member, workspace, events));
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
          client = new AcpMember(member.id, member.wsUrl, workspace);
          this.#members.set(member.id, client);
        }
        events.onMemberStart?.(member, task);
        const reply = await client.ask(task, (text) => events.onMemberText?.(member, text));

        const index = (this.#noteCount.get(member.id) ?? 0) + 1;
        this.#noteCount.set(member.id, index);
        const note = notePath(member.id, index);
        const body = [
          `# ${member.name} — task ${index}`,
          "",
          `## Task\n${task}`,
          "",
          `## Answer\n${reply.text.trim() || "(no answer)"}`,
          reply.toolCalls.length > 0 ? `\n## What it ran\n- ${reply.toolCalls.join("\n- ")}` : "",
        ].join("\n");
        const file = join(this.notesDir, note);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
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

  async cancel(): Promise<void> {
    await Promise.all([...this.#members.values()].map((m) => m.cancel().catch(() => {})));
  }

  close(): void {
    for (const member of this.#members.values()) member.close();
    this.#members.clear();
  }
}
