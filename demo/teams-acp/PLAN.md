# Agents Teams: a LangChain deep agent that delegates to running ACP agents

## Context

The demo can talk to one ACP agent at a time. You want an **Agents Teams** feature: pick a team, and a LangChain deep agent (supervisor) delegates the work to several running ACP agents at once — OpenCode (3006), Claude Code (3003) and Antigravity agy (3007) — with all of them sharing one memory.

What I found while checking the LangChain ACP docs and the published package:

- **`deepagents-acp` is an ACP server only.** It imports `AgentSideConnection` and serves over stdio (`process.stdin`/`stdout`). It has no ACP client, so LangChain cannot, on its own, connect to a running agent at `ws://localhost:3006`. That side is ours to write, and the ACP SDK already has `createWebSocketStream` for exactly this.
- **Its multi-agent routing can't be driven by a standard client.** `deepagents-acp` picks the agent from `params.configOptions.agent` on `session/new`, but `configOptions` is not part of the ACP schema: the SDK's `zNewSessionRequest` strips it before the handler runs (verified — only `cwd`, `mcpServers`, `additionalDirectories` and `_meta` survive). So a session always gets the first agent. Stage 1 tests this, and the team selector is built as a **session config option** instead, which the demo already supports.
- **Shared memory exists in deepagents.** The filesystem backend "is shared between the supervisor agent and subagents, and any files a subagent writes ... continue to be available to the supervisor agent and other subagents."
- **Parallel work:** the supervisor runs members in parallel by issuing several `task` calls in one turn. Skip `AsyncSubAgent`, which needs a LangGraph Platform deployment (`graphId`/`url`).
- **Supervisor model:** the OmniRoute OpenAI-compatible gateway at `http://localhost:20128/v1` that opencode already uses (it responds). Read its `baseURL` and `apiKey` from `~/.config/opencode/opencode.jsonc`, with env overrides. No cloud key.

## Stage 1 — Feasibility spike (go/no-go)

Scripts in the scratchpad, nothing committed. Each has a clear pass mark:

1. **ACP client over WebSocket from Node.** `createWebSocketStream("ws://localhost:3006/message", { WebSocket })` plus `ClientSideConnection` → `initialize`, `session/new`, `session/prompt` "reply with ok". **Pass:** the reply text arrives. Repeat against 3003 and 3007.
2. **Supervisor model.** `ChatOpenAI` from `@langchain/openai` with the gateway's `baseURL`/`apiKey` → one short call. **Pass:** a reply, and tool calling works with a trivial zod tool.
3. **`DeepAgentsServer` agent routing.** Run it with two agents behind `stdio-to-ws`, connect, and try to select the second. **Expected:** not selectable, which is why Stage 3 uses a config option. If it does work, Stage 3 can use `DeepAgentsServer` directly instead.

Stop and report if 1 or 2 fail. Dependencies (`deepagents`, `@langchain/openai`, `@langchain/core`) install into the repo as devDependencies, since only the demo uses them.

## Stage 2 — One deep agent driving OpenCode

New `demo/teams-acp/`, following the structure of `demo/agy-acp/` (pure logic in its own file, tested; process and I/O around it).

- **`acp-member.ts`** — an ACP client for one running agent: connect over WebSocket, `session/new` with the workspace, `prompt(text)` collecting `agent_message_chunk` text and tool calls, auto-allow `session/request_permission` (members run headless), `close()`. Members are lazy: connect on first use.
- **`members.ts`** — the registry: `opencode` → 3006, `claude` → 3003, `agy` → 3007, each with a name and description, mirroring `demo/lib/agents.ts`. Each member becomes a LangChain tool `ask_<member>({ task })` that returns the member's answer and writes it to the shared filesystem as `/team/<member>-<n>.md`, so every member and the supervisor can read it.
- **`agent.ts`** — `createDeepAgent({ model, tools, backend, systemPrompt })` with the supervisor prompt: plan the work, delegate to members, prefer several delegations in one turn, then summarize. `backend` is one instance per session, shared by the supervisor and its subagents.
- **`cli.ts`** — run a team from the terminal with one prompt, printing the stream. This verifies Stage 2 without any ACP wiring.

## Stage 3 — Teams over ACP, with the selector in the demo

- **`demo/teams-acp/index.ts`** — the ACP server, built like `demo/agy-acp/index.ts` on `AgentSideConnection` (or `DeepAgentsServer` if Stage 1.3 passes), advertising:
  - a `team` select config option (category `"team"`): **OpenCode solo**, **Pair** (OpenCode + Claude), **Full team** (OpenCode + Claude + agy). Changing it rebuilds the agent for the session and keeps its memory.
  - `promptCapabilities` text only; no `loadSession` for now.
- **Streaming** — map the LangGraph stream to `session/update`s: assistant text to `agent_message_chunk`, each member delegation to a `tool_call` / `tool_call_update` carrying that member's reply, so the demo's existing timeline shows who did what. `demo/agy-acp/protocol.ts` has the tool-call shapes to copy.
- **Shared memory** — one backend per ACP session. The team's notes live under `/team/`, and the system prompt tells members to read what the others wrote.
- **Demo wiring** — an `AGENT_CONFIGS` entry in `demo/lib/agents.ts`: "Agents Teams" on port 3008, `command: 'npx -y stdio-to-ws "node demo/teams-acp/index.ts --workspace $PWD" --port 3008'`. Add a Team select to `demo/components/model-settings.tsx` using the existing `findSelect(options, "team", /team/)` pattern, next to the model and effort controls.
- **Docs** — a README section: what a team is, how to start the members and the team server, and that members must be running.

## Verification

- `pnpm test` (new vitest files for the pure parts: the member registry, the team config options, the stream-to-update mapping), `pnpm lint`, `npx tsc --noEmit -p demo`.
- Stage 2: `node demo/teams-acp/cli.ts --team pair "Summarize demo/lib/agents.ts, then list its exports"` returns a combined answer, and `/team/*.md` holds each member's notes.
- Parallelism: a prompt naming two members finishes in about the time of the slower one, not the sum. Check the timestamps in the stream.
- Stage 3, end to end: start the member agents plus port 3008, pick "Agents Teams" in the demo, switch the Team select, send a prompt, and confirm the per-member tool calls stream in and a second prompt can build on the first team's notes.

## Stage 1 results (verified)

Run on 2026-09-19 against the agents running on this machine.

| Check | Result |
| --- | --- |
| ACP client over WebSocket (`createWebSocketStream` + `ClientSideConnection`) | **Pass.** OpenCode 3006, Claude Code 3003 and agy 3007 each answered a prompt with "ok" (43s, 6s, 11s). |
| Supervisor model through the OmniRoute gateway (`ChatOpenAI`, `http://localhost:20128/v1`) | **Pass.** Chat replies, and `bindTools` returns a well-formed tool call. |
| `DeepAgentsServer` agent routing by the client | **Not possible.** With two agents configured and the client asking for the second, the session got the first ("ALPHA"), because the SDK strips `configOptions`. The team picker is a session config option instead. |

Dependencies added as devDependencies: `deepagents`, `@langchain/openai`, `@langchain/core`, `zod`.

## Stage 2 and 3 results (verified)

- **Stage 2, CLI:** the Pair team ran OpenCode and Claude Code **in parallel** (both delegated
  at ~30.4s, finishing 21s apart rather than one after the other) and answered both questions
  correctly. Each answer was filed under `notes/`.
- **Stage 3, over ACP:** `session/new` reports the Team picker with all three teams, switching
  to Pair works, both members were delegated in parallel (both at 10.9s), their tool cards
  carried each member's own answer, and turn 1 ended with a correct combined reply. Turn 2,
  told not to ask anyone again, answered from `/notes/claude-01.md` — shared memory across
  turns.

### Bugs this verification found

1. The supervisor's answer never reached the client, because no text was streamed.
2. Tool output and titles reached the client as raw LangChain JSON.
3. Token streaming is impossible here: both `streaming: true` and LangGraph's `messages`
   stream mode make deepagents' `patchToolCallsMiddleware` fail the turn with
   "expected AIMessage or Command, got object". The server streams state per step instead.
4. The supervisor's filesystem tool could reach the whole disk and crashed on a permission
   error in a sibling repository. `FilesystemBackend` now runs with `virtualMode: true`.
