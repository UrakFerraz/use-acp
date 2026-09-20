import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { load } from "@langchain/core/load";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import type { Runnable } from "@langchain/core/runnables";
import { pull } from "langchain/hub";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

/**
 * A prompt as a human writes it: a short document you can diff, review and edit without
 * knowing anything about LangChain's serialization format. This is what belongs in a repo.
 */
export type PromptSpec = {
  name: string;
  description?: string;
  /** Free-form; a version string makes "which prompt produced this run" answerable. */
  version?: string;
  messages: { role: "system" | "human" | "ai"; content: string }[];
};

const readFormat = (path: string): "json" | "yaml" => {
  const ext = extname(path).toLowerCase();
  if (ext === ".json") return "json";
  if (ext === ".yaml" || ext === ".yml") return "yaml";
  throw new Error(`Unsupported prompt file extension: ${ext || path}`);
};

async function readStructured(path: string): Promise<unknown> {
  const text = await readFile(path, "utf8");
  return readFormat(path) === "json" ? JSON.parse(text) : parseYaml(text);
}

async function writeStructured(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const text =
    readFormat(path) === "json" ? `${JSON.stringify(data, null, 2)}\n` : stringifyYaml(data);
  await writeFile(path, text, "utf8");
}

/** Build a runnable template from a spec. Roles map onto LangChain's message tuples. */
export function promptFromSpec(spec: PromptSpec): ChatPromptTemplate {
  return ChatPromptTemplate.fromMessages(
    spec.messages.map((message) => [message.role, message.content] as const),
  );
}

/** Load `.json` / `.yaml` / `.yml` written in the {@link PromptSpec} shape. */
export async function loadPromptSpec(path: string): Promise<{
  spec: PromptSpec;
  prompt: ChatPromptTemplate;
}> {
  const spec = (await readStructured(path)) as PromptSpec;
  if (!Array.isArray(spec?.messages)) {
    throw new Error(`${path} is not a prompt spec: expected a "messages" array.`);
  }
  return { spec, prompt: promptFromSpec(spec) };
}

export async function savePromptSpec(path: string, spec: PromptSpec): Promise<void> {
  await writeStructured(path, spec);
}

/**
 * The other half of prompt persistence: LangChain's own serialization.
 *
 * `toJSON()` / `load()` round-trip the *object graph*, so partial variables, output parsers
 * and few-shot selectors survive — things a hand-written spec cannot express. The cost is a
 * verbose, machine-shaped file. Use this for prompts a program builds; use {@link PromptSpec}
 * for prompts a person maintains.
 */
export async function saveSerializedPrompt(path: string, prompt: ChatPromptTemplate) {
  await writeStructured(path, prompt.toJSON());
}

/**
 * Rehydrate a prompt written by {@link saveSerializedPrompt}.
 *
 * `load()` instantiates classes named in the payload, so it is effectively executing
 * configuration. Only call it on files you produced. `secretsFromEnv` stays off here.
 */
export async function loadSerializedPrompt(path: string): Promise<ChatPromptTemplate> {
  const payload = await readStructured(path);
  return load<ChatPromptTemplate>(JSON.stringify(payload));
}

/**
 * Pull a prompt from LangChain Hub by `owner/repo` or `owner/repo:commit`.
 *
 * The hub is the remote counterpart to the files above: prompts are versioned centrally and
 * an edit ships without a redeploy. The trade is a network call on a hot path and a prompt
 * that is no longer pinned by your git history — pin a commit hash in production.
 *
 * Requires `LANGSMITH_API_KEY` (or `LANGCHAIN_API_KEY`).
 */
export async function pullPromptFromHub<T extends Runnable = ChatPromptTemplate>(
  ownerRepoCommit: string,
  options: { apiKey?: string } = {},
): Promise<T> {
  const apiKey =
    options.apiKey ?? process.env.LANGSMITH_API_KEY ?? process.env.LANGCHAIN_API_KEY ?? undefined;
  if (!apiKey) {
    throw new Error(
      "LangChain Hub needs LANGSMITH_API_KEY (or LANGCHAIN_API_KEY). " +
        "Get one at https://smith.langchain.com/settings.",
    );
  }
  return pull<T>(ownerRepoCommit, { apiKey });
}

/** True when {@link pullPromptFromHub} has a key to work with. */
export function hubConfigured(): boolean {
  return Boolean(process.env.LANGSMITH_API_KEY ?? process.env.LANGCHAIN_API_KEY);
}

/**
 * Hub first, local file as the fallback — the production-shaped pattern.
 *
 * A hub outage, a rate limit or a missing key should not take the agent down, so the file
 * checked into the repo is the floor. Log which one you got; silently serving a stale local
 * prompt while believing you pulled the latest is the failure mode worth avoiding.
 */
export async function resolvePrompt(options: {
  hubRef?: string;
  fallbackPath: string;
}): Promise<{ prompt: ChatPromptTemplate; source: "hub" | "file" }> {
  if (options.hubRef && hubConfigured()) {
    try {
      return { prompt: await pullPromptFromHub<ChatPromptTemplate>(options.hubRef), source: "hub" };
    } catch (error) {
      console.warn(`Hub pull failed (${String(error)}); falling back to ${options.fallbackPath}`);
    }
  }
  const { prompt } = await loadPromptSpec(options.fallbackPath);
  return { prompt, source: "file" };
}
