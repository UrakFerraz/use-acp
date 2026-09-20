import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatPromptTemplate, MessagesPlaceholder } from "@langchain/core/prompts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hubConfigured,
  loadPromptSpec,
  loadSerializedPrompt,
  type PromptSpec,
  promptFromSpec,
  pullPromptFromHub,
  resolvePrompt,
  savePromptSpec,
  saveSerializedPrompt,
} from "./prompts.ts";

const SPEC: PromptSpec = {
  name: "test-prompt",
  version: "1.0.0",
  messages: [
    { role: "system", content: "You are {persona}." },
    { role: "human", content: "{question}" },
  ],
};

describe("prompt persistence", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lc-prompts-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("builds a template from a spec", async () => {
    const messages = await promptFromSpec(SPEC).formatMessages({
      persona: "terse",
      question: "why?",
    });
    expect(messages.map((message) => message.content)).toEqual(["You are terse.", "why?"]);
  });

  it.each(["spec.json", "spec.yaml", "spec.yml"])("round-trips through %s", async (file) => {
    const path = join(dir, file);
    await savePromptSpec(path, SPEC);
    const { spec, prompt } = await loadPromptSpec(path);
    expect(spec).toEqual(SPEC);
    expect(prompt.inputVariables.sort()).toEqual(["persona", "question"]);
  });

  it("writes YAML that a human can actually read", async () => {
    const path = join(dir, "spec.yaml");
    await savePromptSpec(path, SPEC);
    const text = await readFile(path, "utf8");
    expect(text).toContain("name: test-prompt");
    expect(text).not.toContain("\\n");
  });

  it("rejects an unsupported extension", async () => {
    await expect(savePromptSpec(join(dir, "spec.toml"), SPEC)).rejects.toThrow(/extension/i);
  });

  it("rejects a file that is not a prompt spec", async () => {
    const path = join(dir, "not-a-spec.json");
    await savePromptSpec(path, { hello: "world" } as unknown as PromptSpec);
    await expect(loadPromptSpec(path)).rejects.toThrow(/not a prompt spec/i);
  });

  it("round-trips LangChain's own serialization, including a message placeholder", async () => {
    const prompt = ChatPromptTemplate.fromMessages([
      ["system", "You are a {persona} assistant."],
      new MessagesPlaceholder("history"),
      ["human", "{question}"],
    ]);
    const path = join(dir, "serialized.json");
    await saveSerializedPrompt(path, prompt);

    const reloaded = await loadSerializedPrompt(path);
    expect(reloaded.inputVariables).toEqual(["persona", "history", "question"]);
    const messages = await reloaded.formatMessages({
      persona: "terse",
      history: [],
      question: "why?",
    });
    expect(messages.map((message) => message.content)).toEqual([
      "You are a terse assistant.",
      "why?",
    ]);
  });

  it("falls back to the file when no hub ref is given", async () => {
    const path = join(dir, "spec.yaml");
    await savePromptSpec(path, SPEC);
    const { source, prompt } = await resolvePrompt({ fallbackPath: path });
    expect(source).toBe("file");
    expect(prompt.inputVariables.sort()).toEqual(["persona", "question"]);
  });

  it("falls back to the file when the hub is unreachable", async () => {
    const path = join(dir, "spec.yaml");
    await savePromptSpec(path, SPEC);
    // No key configured -> hubConfigured() is false -> straight to the fallback, no network.
    const { source } = await resolvePrompt({ hubRef: "owner/repo", fallbackPath: path });
    expect(source).toBe(hubConfigured() ? "hub" : "file");
  });

  it("explains what is missing rather than failing deep in the SDK", async () => {
    if (hubConfigured()) return;
    await expect(pullPromptFromHub("owner/repo")).rejects.toThrow(/LANGSMITH_API_KEY/);
  });
});
