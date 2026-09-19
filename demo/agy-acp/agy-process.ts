import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { type AgyEvent, buildArgs, type ProcessOptions, parseEvent } from "./protocol.ts";

const AGY_BIN = process.env.AGY_BIN ?? "agy";

// How long an idle process gets to flush its history after stdin closes
const EXIT_GRACE_MS = 5000;

/**
 * One `agy -p= --input-format stream-json` process. It keeps a conversation open and
 * runs one turn per line written to stdin.
 */
export class AgyProcess {
  readonly options: ProcessOptions;
  readonly conversationId: Promise<string>;
  readonly exited: Promise<number | null>;
  // The model the process reports in its init event; absent when agy uses its default
  model: string | undefined;
  onEvent: ((event: AgyEvent) => void) | undefined;
  #child: ChildProcess;

  constructor(options: ProcessOptions) {
    this.options = options;
    const args = buildArgs(options);
    console.error(`[agy-acp] ${AGY_BIN} ${args.join(" ")}`);
    this.#child = spawn(AGY_BIN, args, {
      cwd: options.workspace,
      // stdout carries agy's events; our own stdout is the ACP channel
      stdio: ["pipe", "pipe", "inherit"],
    });

    let resolveConversation: (id: string) => void = () => {};
    let rejectConversation: (error: Error) => void = () => {};
    this.conversationId = new Promise((resolve, reject) => {
      resolveConversation = resolve;
      rejectConversation = reject;
    });
    // Callers that never await it must not crash the bridge on an early exit
    this.conversationId.catch(() => {});

    this.exited = new Promise((resolve) => {
      this.#child.once("exit", (code) => {
        rejectConversation(new Error(`agy exited with code ${code} before it started`));
        resolve(code);
      });
      this.#child.once("error", (error) => {
        rejectConversation(error);
        resolve(null);
      });
    });

    const lines = createInterface({ input: this.#child.stdout as NodeJS.ReadableStream });
    lines.on("line", (line) => {
      const event = parseEvent(line);
      if (!event) {
        if (line.trim()) console.error(`[agy-acp] agy: ${line}`);
        return;
      }
      if (event.event === "init" && "init" in event) {
        this.model = event.init.model;
        resolveConversation(event.conversation_id);
      }
      this.onEvent?.(event);
    });
  }

  send(line: string): void {
    this.#child.stdin?.write(`${line}\n`);
  }

  /** Interrupts the running turn. */
  interrupt(): void {
    this.#child.kill("SIGINT");
  }

  /** Closes stdin so agy finishes and saves the conversation, killing it if it hangs. */
  async close(): Promise<void> {
    this.#child.stdin?.end();
    const timer = setTimeout(() => this.#child.kill("SIGKILL"), EXIT_GRACE_MS);
    await this.exited;
    clearTimeout(timer);
  }
}

/** Lists the models `agy models` offers, as raw stdout. */
export function listModels(): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(AGY_BIN, ["models"], { stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.once("error", () => resolve(""));
    child.once("close", () => resolve(stdout));
  });
}
