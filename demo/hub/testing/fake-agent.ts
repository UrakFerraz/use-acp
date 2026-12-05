/**
 * A stand-in ACP agent for the hub's integration test, speaking ACP over stdio. Its prompts are slow
 * on purpose, so a test can drop the page in the middle of one.
 *
 *  - any prompt: streams CHUNKS text chunks, `chunk1 ` .. `chunkN `, 60 ms apart, then ends the turn
 *  - the prompt "hold": streams the first two chunks, then waits for the `_test/release` notification
 *    before streaming the rest, so a test can drop the page with the turn certain to be running
 *  - the prompt "permission": asks the client for permission first and streams `granted:<optionId>`
 *  - loadSession: streams `LOADED-BY-AGENT`, so a test can tell the agent was asked to load
 *  - the prompt "spawn": starts a `sleep` child, as a tool call would, and streams `spawned:<pid>`
 *  - the prompt "spawn-tree": the same with `sh -c "sleep 300 & wait"`, a child with one of its own
 *  - session/cancel: ends a turn held by "hold" at once, with stopReason "cancelled"
 */
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  type Agent,
  AgentSideConnection,
  type InitializeResponse,
  type NewSessionResponse,
  ndJsonStream,
  PROTOCOL_VERSION,
  type PromptRequest,
  type PromptResponse,
} from "@agentclientprotocol/sdk";

const CHUNKS = Number(process.env.FAKE_AGENT_CHUNKS ?? 6);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeAgent implements Agent {
  #connection: AgentSideConnection;
  #sessions = 0;
  #release: (() => void) | null = null;
  #released = false;
  #cancelled = false;
  constructor(connection: AgentSideConnection) {
    this.#connection = connection;
  }

  async extNotification(method: string) {
    if (method !== "_test/release") return;
    this.#released = true;
    this.#release?.();
  }

  async initialize(): Promise<InitializeResponse> {
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: { loadSession: true },
      _meta: { pid: process.pid },
    };
  }
  async authenticate() {}
  async newSession(): Promise<NewSessionResponse> {
    this.#sessions += 1;
    return { sessionId: `fake-${process.pid}-${this.#sessions}` };
  }
  async loadSession(params: { sessionId: string }) {
    await this.#say(params.sessionId, "LOADED-BY-AGENT");
    return {};
  }
  async cancel() {
    this.#cancelled = true;
    this.#release?.();
  }

  async prompt(params: PromptRequest): Promise<PromptResponse> {
    // A cancel counts for the turn it arrives in, not the next one
    this.#cancelled = false;
    const asked = params.prompt.some((b) => b.type === "text" && b.text === "permission");
    const spawning = params.prompt.find(
      (b) => b.type === "text" && (b.text === "spawn" || b.text === "spawn-tree"),
    );
    if (spawning?.type === "text") {
      const child =
        spawning.text === "spawn"
          ? spawn("sleep", ["300"], { stdio: "ignore" })
          : spawn("sh", ["-c", "sleep 300 & wait"], { stdio: "ignore" });
      await new Promise((resolve) => child.once("spawn", resolve));
      await this.#say(params.sessionId, `spawned:${child.pid}`);
      return { stopReason: "end_turn" };
    }
    if (asked) {
      const answer = await this.#connection.requestPermission({
        sessionId: params.sessionId,
        toolCall: { toolCallId: "t1", title: "do it" },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      });
      const choice = answer.outcome.outcome === "selected" ? answer.outcome.optionId : "none";
      await this.#say(params.sessionId, `granted:${choice}`);
    } else {
      const hold = params.prompt.some((b) => b.type === "text" && b.text === "hold");
      for (let i = 1; i <= CHUNKS; i++) {
        if (hold && i === 3 && !this.#released) {
          await new Promise<void>((resolve) => {
            this.#release = resolve;
          });
        }
        if (this.#cancelled) {
          this.#cancelled = false;
          return { stopReason: "cancelled" };
        }
        await sleep(60);
        await this.#say(params.sessionId, `chunk${i} `);
      }
    }
    return {
      stopReason: "end_turn",
      usage: { inputTokens: 1, outputTokens: CHUNKS, totalTokens: CHUNKS + 1 },
    };
  }

  async #say(sessionId: string, text: string) {
    await this.#connection.sessionUpdate({
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    });
  }
}

new AgentSideConnection(
  (connection) => new FakeAgent(connection),
  ndJsonStream(
    Writable.toWeb(process.stdout),
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  ),
);
