/**
 * Runs one team prompt from the terminal:
 *
 *   node demo/teams-acp/cli.ts --team pair "Summarize demo/lib/agents.ts"
 *
 * The team's members must already be running (see the demo's agent list for the commands).
 */
import { join } from "node:path";
import { HumanMessage } from "@langchain/core/messages";
import { Team } from "./agent.ts";
import { TEAMS, teamById } from "./teams.ts";

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

const teamId = argValue("--team") ?? TEAMS[0].id;
const team = teamById(teamId);
if (!team) {
  console.error(`Unknown team ${teamId}. Known: ${TEAMS.map((t) => t.id).join(", ")}`);
  process.exit(1);
}

const prompt = process.argv.slice(2).filter((a) => !a.startsWith("--") && a !== teamId);
if (prompt.length === 0) {
  console.error('Usage: node demo/teams-acp/cli.ts --team <id> "your prompt"');
  process.exit(1);
}

const workspace = argValue("--workspace") ?? process.cwd();
const notesDir = argValue("--notes") ?? join(workspace, ".teams", `cli-${Date.now()}`);
const started = Date.now();
const since = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;

const runner = new Team(team, workspace, notesDir, {
  onMemberStart: (member, task) =>
    console.log(`[${since()}] → ${member.name}: ${task.slice(0, 120)}`),
  onMemberDone: (member, _reply, note) => console.log(`[${since()}] ← ${member.name} (${note})`),
});

console.log(`Team: ${team.name}  notes: ${notesDir}`);
const result = await runner.agent.invoke({ messages: [new HumanMessage(prompt.join(" "))] });
const last = result.messages.at(-1);
console.log(`\n[${since()}] Supervisor:\n${typeof last?.content === "string" ? last.content : ""}`);
runner.close();
