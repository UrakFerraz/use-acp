import { randomUUID } from "node:crypto";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import { BaseChatModel, type BindToolsInput } from "@langchain/core/language_models/chat_models";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";
import { ChatOpenAI } from "@langchain/openai";

/** One scripted turn of tool calls for {@link EchoChatModel}. */
export type ScriptedToolCall = { name: string; args: Record<string, unknown>; id: string };

/**
 * A deterministic stand-in for a real chat model, so every example runs with no API key and
 * every assertion in the tests is stable.
 *
 * Its reply names how much conversation it was given, which is the point: when a checkpointer
 * is doing its job, a resumed thread shows *more* context than a fresh one, and you can see
 * that in the output without trusting a model to behave.
 *
 * `toolCalls` scripts the agent loop: entry N is what the model "decides" on the Nth model
 * call within a single run. The index is derived from the messages rather than kept as
 * instance state, so the same model can serve many runs and many threads.
 */
export class EchoChatModel extends BaseChatModel {
  readonly #toolCalls: ScriptedToolCall[][];

  constructor(toolCalls: ScriptedToolCall[][] = []) {
    super({});
    this.#toolCalls = toolCalls;
  }

  _llmType(): string {
    return "echo";
  }

  _combineLLMOutput(): Record<string, never> {
    return {};
  }

  /** The agent binds its tools here; this model ignores schemas and follows its script. */
  bindTools(_tools: BindToolsInput[]): this {
    return this;
  }

  async _generate(
    messages: BaseMessage[],
    _options?: this["ParsedCallOptions"],
    _runManager?: CallbackManagerForLLMRun,
  ): Promise<ChatResult> {
    // How many times have we already been called inside *this* run? One per AI message that
    // asked for a tool since the last human turn.
    const sinceHuman = messages.slice(
      messages.findLastIndex((message) => message.getType() === "human") + 1,
    );
    const step = sinceHuman.filter(
      (message) => message.getType() === "ai" && (message as AIMessage).tool_calls?.length,
    ).length;

    const scripted = this.#toolCalls[step] ?? [];
    if (scripted.length > 0) {
      return {
        generations: [
          {
            text: "",
            message: new AIMessage({
              id: randomUUID(),
              content: "",
              tool_calls: scripted.map((call) => ({ ...call, type: "tool_call" as const })),
            }),
          },
        ],
        llmOutput: {},
      };
    }

    const humanTurns = messages.filter((message) => message.getType() === "human");
    const asText = (message: BaseMessage | undefined): string =>
      typeof message?.content === "string" ? message.content : JSON.stringify(message?.content);
    const toolResults = sinceHuman
      .filter((message) => message.getType() === "tool")
      .map((message) => asText(message));

    const parts = [`[echo] ${humanTurns.length} human turn(s) in context.`];
    if (humanTurns.length > 1) parts.push(`First was: "${asText(humanTurns[0])}".`);
    parts.push(`Latest: "${asText(humanTurns.at(-1))}".`);
    if (toolResults.length > 0) parts.push(`Tools said: ${toolResults.join("; ")}.`);

    return {
      generations: [
        {
          text: parts.join(" "),
          message: new AIMessage({ id: randomUUID(), content: parts.join(" ") }),
        },
      ],
      llmOutput: {},
    };
  }
}

/**
 * Every example runs without a cloud key: with `OPENAI_API_KEY` unset you get
 * {@link EchoChatModel}, with it set you get the real thing and nothing else changes.
 *
 * `OPENAI_BASE_URL` points at any OpenAI-compatible gateway (Ollama, vLLM, a proxy);
 * `LANGCHAIN_EXAMPLE_MODEL` picks the model id.
 */
export function resolveModel(options: { toolCalls?: ScriptedToolCall[][] } = {}): BaseChatModel {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return new EchoChatModel(options.toolCalls);

  const baseURL = process.env.OPENAI_BASE_URL;
  return new ChatOpenAI({
    apiKey,
    model: process.env.LANGCHAIN_EXAMPLE_MODEL ?? "gpt-4.1-mini",
    temperature: 0,
    ...(baseURL ? { configuration: { baseURL } } : {}),
  });
}

/** True when {@link resolveModel} returns a live model, so examples can label their output. */
export function usingRealModel(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}
