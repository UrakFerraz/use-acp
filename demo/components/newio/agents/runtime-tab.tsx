import { Play, Plus, RotateCw, Square, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { WorkspaceFolder } from "@/components/workspace-folder";
import { AGENT_TYPE_OPTIONS, runtimeStatus, SESSION_MODE_OPTIONS } from "@/lib/newio/agent-types";
import { effortChoices, modelChoices, NOT_SET, withSaved } from "@/lib/newio/runtime-choices";
import { SUBAGENT_OPTIONS, SUBAGENT_SUPPORT, supportsPolicy } from "@/lib/newio/subagents";
import { cn } from "@/lib/utils";
import { DEFAULT_FOLDER } from "@/lib/workspace-folder";
import type {
  AgentType,
  NewioAgent,
  SessionMode,
  SubagentPolicy,
} from "../../../../backend/src/newio/contract.ts";
import { useNewio, useNewioClient } from "../newio-context";

interface Draft {
  type: AgentType;
  command: string;
  args: string;
  cwd: string;
  session_mode: SessionMode;
  env: Array<{ key: string; value: string }>;
  /** "" is not set */
  model: string;
  effort: string;
  subagents: SubagentPolicy;
  team_model: string;
  team_effort: string;
  permission_mode: string;
  coordinator: boolean;
}

function draftOf(agent: NewioAgent): Draft {
  const runtime = agent.runtime;
  return {
    type: runtime?.type ?? "claude-code",
    command: runtime?.command ?? "",
    args: (runtime?.args ?? []).join(" "),
    cwd: runtime?.cwd ?? DEFAULT_FOLDER,
    session_mode: runtime?.session_mode ?? "chat-shared",
    env: Object.entries(runtime?.env ?? {}).map(([key, value]) => ({ key, value })),
    model: runtime?.model ?? "",
    effort: runtime?.effort ?? "",
    subagents: runtime?.subagents ?? "agent",
    team_model: runtime?.team_model ?? "",
    team_effort: runtime?.team_effort ?? "",
    permission_mode: runtime?.permission_mode ?? "",
    coordinator: runtime?.coordinator ?? false,
  };
}

/**
 * How the connector runs this agent — Newio's `newio agent add/update/env` as a form: which ACP
 * program, its working directory, session mode and environment, plus start/stop. The connector
 * (`pnpm newio:connector`) picks the change up live.
 */
export function RuntimeTab({ agent }: { agent: NewioAgent }) {
  const client = useNewioClient();
  const live = useNewio((state) => state.agentLive[agent.id]);
  const [draft, setDraft] = useState<Draft>(() => draftOf(agent));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when another agent opens
  useEffect(() => setDraft(draftOf(agent)), [agent.id]);
  const status = runtimeStatus(agent.runtime?.status);
  const option = AGENT_TYPE_OPTIONS.find((o) => o.type === draft.type);
  // What the saved program offered says nothing about another one
  const sameProgram =
    agent.runtime?.type === draft.type && agent.runtime.command === (draft.command.trim() || null);
  const reported = sameProgram ? agent.runtime?.config_options : null;
  const models = modelChoices(reported, draft.model || null);
  const efforts = effortChoices(reported, draft.model || null, draft.effort || null);
  const listed = (reported?.models.length ?? 0) > 0;
  const team = SUBAGENT_SUPPORT[draft.type];
  const modes = withSaved(reported?.modes ?? [], draft.permission_mode || null);
  const modesListed = (reported?.modes?.length ?? 0) > 0;
  // A team picks from the same lists as the agent; its effort levels follow its own model
  const teamModels = modelChoices(reported, draft.team_model || null);
  const teamEfforts = effortChoices(
    reported,
    draft.team_model || draft.model || null,
    draft.team_effort || null,
  );

  if (!client) return null;

  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = async () => {
    setError(null);
    try {
      await client.saveRuntime(agent.id, {
        type: draft.type,
        command: draft.command.trim() || null,
        args: draft.args.trim() ? draft.args.trim().split(/\s+/) : [],
        cwd: draft.cwd,
        session_mode: draft.session_mode,
        env: Object.fromEntries(
          draft.env.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]),
        ),
        model: draft.model.trim() || null,
        effort: draft.effort.trim() || null,
        subagents: draft.subagents,
        team_model: draft.team_model.trim() || null,
        team_effort: draft.team_effort.trim() || null,
        permission_mode: draft.permission_mode.trim() || null,
        coordinator: draft.coordinator,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const sync = async (mode: "basic" | "all") => {
    const { env } = await client.captureEnv(agent.id, mode);
    // Replaces the environment, like `newio agent env sync`; custom keys need re-adding after
    set({ env: Object.entries(env).map(([key, value]) => ({ key, value })) });
  };

  const control = (action: "start" | "stop" | "restart") =>
    client.controlAgent(agent.id, { action }).catch((err: Error) => setError(err.message));

  const running = agent.runtime?.desired_state === "running";

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 px-6 py-8">
      <section className="flex items-center gap-4 rounded-xl border p-5">
        <span className={cn("size-3 rounded-full", status.tone)} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{status.label}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {agent.runtime
              ? (agent.runtime.detail ??
                (running ? "Waiting for the connector — run `pnpm newio:connector`" : "Stopped"))
              : "Not configured yet — fill in the runtime below and save"}
          </span>
        </span>
        {agent.runtime && !running && (
          <Button onClick={() => void control("start")}>
            <Play className="size-4" /> Start
          </Button>
        )}
        {agent.runtime && running && (
          <>
            <Button variant="outline" onClick={() => void control("restart")}>
              <RotateCw className="size-4" /> Restart
            </Button>
            <Button variant="outline" onClick={() => void control("stop")}>
              <Square className="size-4" /> Stop
            </Button>
          </>
        )}
      </section>

      <form
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <Label>Agent program</Label>
          <Select
            value={draft.type}
            // Another program names its models its own way
            onValueChange={(value) =>
              set({
                type: value as AgentType,
                model: "",
                effort: "",
                // Kept only where the other program can do the same
                subagents: supportsPolicy(value as AgentType, draft.subagents)
                  ? draft.subagents
                  : "agent",
                team_model: "",
                team_effort: "",
                permission_mode: "",
              })
            }
          >
            <SelectTrigger className="w-full" aria-label="Agent program">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AGENT_TYPE_OPTIONS.map((o) => (
                <SelectItem key={o.type} value={o.type}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {draft.type === "custom"
              ? "Any ACP-compatible executable. The connector launches it; it must already be installed and authenticated."
              : `Launches \`${option?.command}\` unless you override the command. Install and log in to it yourself first.`}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="runtime-command">
              Command {draft.type === "custom" ? "" : "(optional override)"}
            </Label>
            <Input
              id="runtime-command"
              value={draft.command}
              placeholder={
                draft.type === "custom"
                  ? "/usr/local/bin/my-acp-agent"
                  : option?.command.split(" ")[0]
              }
              onChange={(event) => set({ command: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="runtime-args">Arguments</Label>
            <Input
              id="runtime-args"
              value={draft.args}
              placeholder="--flag value"
              onChange={(event) => set({ args: event.target.value })}
            />
          </div>
        </div>

        <WorkspaceFolder
          label="Working directory"
          value={draft.cwd}
          onApply={(cwd) => set({ cwd })}
        />
        <p className="-mt-4 text-xs text-muted-foreground">
          Where the agent launches; its own config lives here too (CLAUDE.md, .mcp.json, AGENTS.md,
          .codex/config.toml…).
        </p>

        <div className="space-y-1.5">
          <Label>Session mode</Label>
          <Select
            value={draft.session_mode}
            onValueChange={(value) => set({ session_mode: value as SessionMode })}
          >
            <SelectTrigger className="w-full" aria-label="Session mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SESSION_MODE_OPTIONS.map((o) => (
                <SelectItem key={o.mode} value={o.mode}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {SESSION_MODE_OPTIONS.find((o) => o.mode === draft.session_mode)?.hint}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="runtime-model">Model</Label>
            {listed ? (
              <Select
                value={draft.model || NOT_SET}
                onValueChange={(value) =>
                  set({ model: value === NOT_SET ? "" : value, effort: "" })
                }
              >
                <SelectTrigger id="runtime-model" className="w-full" aria-label="Model">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOT_SET}>Not set</SelectItem>
                  {models.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                id="runtime-model"
                aria-label="Model"
                value={draft.model}
                placeholder="Not set"
                onChange={(event) => set({ model: event.target.value })}
              />
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="runtime-effort">Effort</Label>
            {listed ? (
              <Select
                value={draft.effort || NOT_SET}
                disabled={efforts.length === 0}
                onValueChange={(value) => set({ effort: value === NOT_SET ? "" : value })}
              >
                <SelectTrigger id="runtime-effort" className="w-full" aria-label="Effort">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOT_SET}>Not set</SelectItem>
                  {efforts.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                id="runtime-effort"
                aria-label="Effort"
                value={draft.effort}
                placeholder="Not set"
                onChange={(event) => set({ effort: event.target.value })}
              />
            )}
          </div>
          <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">
            Every session of this agent runs on them. Not set leaves each session on its own model
            and the program's own effort.{" "}
            {listed
              ? efforts.length === 0 &&
                "This program offers no separate effort level; where it is part of the model's name, pick it there."
              : "Start the agent once to pick from what its program offers; until then, type a name it knows."}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label>Sub-agents</Label>
          <Select
            value={draft.subagents}
            disabled={!team}
            onValueChange={(value) => set({ subagents: value as SubagentPolicy })}
          >
            <SelectTrigger className="w-full" aria-label="Sub-agents">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUBAGENT_OPTIONS.filter((o) => supportsPolicy(draft.type, o.policy)).map((o) => (
                <SelectItem key={o.policy} value={o.policy}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {team
              ? `${SUBAGENT_OPTIONS.find((o) => o.policy === draft.subagents)?.hint} ${
                  draft.subagents === "agent"
                    ? ""
                    : team.applies === "session"
                      ? "A session takes this when it opens; restart the agent to reach open ones."
                      : "This takes hold when the agent next starts."
                }`
              : "This program decides about sub-agents by itself."}
          </p>
          {team && draft.subagents === "team" && (
            <div className="grid gap-4 pt-1 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="runtime-team-model">Team model</Label>
                {listed ? (
                  <Select
                    value={draft.team_model || NOT_SET}
                    disabled={!team.teamModel}
                    onValueChange={(value) =>
                      set({ team_model: value === NOT_SET ? "" : value, team_effort: "" })
                    }
                  >
                    <SelectTrigger
                      id="runtime-team-model"
                      className="w-full"
                      aria-label="Team model"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOT_SET}>Same as the agent</SelectItem>
                      {teamModels.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="runtime-team-model"
                    aria-label="Team model"
                    value={draft.team_model}
                    disabled={!team.teamModel}
                    placeholder="Same as the agent"
                    onChange={(event) => set({ team_model: event.target.value })}
                  />
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="runtime-team-effort">Team effort</Label>
                {listed && team.teamEffort ? (
                  <Select
                    value={draft.team_effort || NOT_SET}
                    disabled={teamEfforts.length === 0}
                    onValueChange={(value) => set({ team_effort: value === NOT_SET ? "" : value })}
                  >
                    <SelectTrigger
                      id="runtime-team-effort"
                      className="w-full"
                      aria-label="Team effort"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOT_SET}>Same as the agent</SelectItem>
                      {teamEfforts.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="runtime-team-effort"
                    aria-label="Team effort"
                    value={draft.team_effort}
                    disabled={!team.teamEffort}
                    placeholder={
                      team.teamEffort ? "Same as the agent" : "Not offered by this program"
                    }
                    onChange={(event) => set({ team_effort: event.target.value })}
                  />
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-4">
          <span>
            <Label htmlFor="runtime-coordinator">Coordinator</Label>
            <span className="mt-1.5 block text-xs text-muted-foreground">
              Lets this agent put your other agents into the groups it creates and run them,
              alongside Work Sessions. Open sessions learn of it when they next start.
            </span>
          </span>
          <Switch
            id="runtime-coordinator"
            aria-label="Coordinator"
            checked={draft.coordinator}
            onCheckedChange={(checked) => set({ coordinator: checked })}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="runtime-permissions">Permissions</Label>
          {modesListed ? (
            <Select
              value={draft.permission_mode || NOT_SET}
              onValueChange={(value) => set({ permission_mode: value === NOT_SET ? "" : value })}
            >
              <SelectTrigger id="runtime-permissions" className="w-full" aria-label="Permissions">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NOT_SET}>Not set</SelectItem>
                {modes.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              id="runtime-permissions"
              aria-label="Permissions"
              value={draft.permission_mode}
              placeholder="Not set"
              onChange={(event) => set({ permission_mode: event.target.value })}
            />
          )}
          <p className="text-xs text-muted-foreground">
            The mode every session of this agent opens in, from the ones its program offers. Not set
            leaves the program's own. A session takes it when it opens and when it changes here;
            after that the agent may move on by itself, as when a plan is approved.
            {!modesListed && " Start the agent once to pick from its program's modes."}
          </p>
        </div>

        {live && live.sessions.length > 0 && (
          <div className="space-y-1.5">
            <Label>Sessions</Label>
            <ul aria-label="Sessions" className="divide-y rounded-lg border text-sm">
              {live.sessions.map((session) => (
                <li key={session.route_key} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">
                    {session.route_key}
                  </span>
                  <span className="text-muted-foreground">
                    {[session.model?.current, session.effort?.current, session.mode?.current]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </span>
                  {session.pick && (
                    <span className="text-xs text-muted-foreground">picked in conversation</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>Environment</Label>
            <span className="flex gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => void sync("basic")}>
                Sync basic
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void sync("all")}>
                Sync all
              </Button>
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            The connector doesn't pass its own environment through. At minimum PATH must reach the
            agent's executable (and npx/uvx for its MCP servers). Sync captures the backend's
            environment: basic = PATH, HOME, USER, SHELL, LANG, TZ, TMPDIR and LC_*.
          </p>
          <ul className="space-y-2">
            {draft.env.map((row, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place
              <li key={index} className="flex gap-2">
                <Input
                  value={row.key}
                  placeholder="KEY"
                  className="w-48 font-mono text-xs"
                  onChange={(event) =>
                    set({
                      env: draft.env.map((r, i) =>
                        i === index ? { ...r, key: event.target.value } : r,
                      ),
                    })
                  }
                />
                <Input
                  value={row.value}
                  placeholder="value"
                  className="flex-1 font-mono text-xs"
                  onChange={(event) =>
                    set({
                      env: draft.env.map((r, i) =>
                        i === index ? { ...r, value: event.target.value } : r,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={`Remove ${row.key || "variable"}`}
                  onClick={() => set({ env: draft.env.filter((_, i) => i !== index) })}
                  className="px-1 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => set({ env: [...draft.env, { key: "", value: "" }] })}
          >
            <Plus className="size-4" /> Add variable
          </Button>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex items-center gap-3">
          <Button type="submit">{saved ? "Saved" : "Save runtime"}</Button>
          {agent.runtime && running && (
            <span className="text-xs text-muted-foreground">
              Model and effort reach each session at its next turn; other changes apply on the
              agent's next start.
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
