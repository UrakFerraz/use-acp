import { describe, expect, it } from "vitest";
import { z } from "zod";
import { extractJsonObject, parseEnvelope } from "./json-extract.ts";

describe("extractJsonObject", () => {
  it("parses a plain JSON object with no surrounding text", () => {
    expect(extractJsonObject('{"status":"success"}')).toEqual({ status: "success" });
  });

  it("prefers the last fenced code block", () => {
    const text = [
      "Let me think:",
      "```json",
      '{"status":"fail","summary":"draft"}',
      "```",
      "Actually, here's my final answer:",
      "```json",
      '{"status":"success","summary":"final"}',
      "```",
    ].join("\n");
    expect(extractJsonObject(text)).toEqual({ status: "success", summary: "final" });
  });

  it("accepts a fence with no language tag", () => {
    const text = 'prose\n```\n{"status":"success"}\n```\n';
    expect(extractJsonObject(text)).toEqual({ status: "success" });
  });

  it("falls back to brace scanning when there is no fence", () => {
    const text = 'Here is my result: {"status":"success","summary":"done"} Thanks!';
    expect(extractJsonObject(text)).toEqual({ status: "success", summary: "done" });
  });

  it("handles braces and quotes inside string values", () => {
    const text = 'prose {"status":"success","note":"use { and } in \\"quotes\\" here"} trailing';
    expect(extractJsonObject(text)).toEqual({
      status: "success",
      note: 'use { and } in "quotes" here',
    });
  });

  it("handles nested objects", () => {
    const text = '{"status":"success","findings":[{"file":"a.ts"},{"file":"b.ts"}]}';
    expect(extractJsonObject(text)).toEqual({
      status: "success",
      findings: [{ file: "a.ts" }, { file: "b.ts" }],
    });
  });

  it("skips an earlier unbalanced-looking object to find the real one", () => {
    const text = 'note: { not json here {"status":"success"}';
    expect(extractJsonObject(text)).toEqual({ status: "success" });
  });

  it("throws when there is no JSON object anywhere in the text", () => {
    expect(() => extractJsonObject("just prose, no braces at all")).toThrow(
      "no JSON object found in response",
    );
  });

  it("throws for text with only an opening brace", () => {
    expect(() => extractJsonObject("prose { still not json")).toThrow(
      "no JSON object found in response",
    );
  });
});

describe("parseEnvelope", () => {
  const schema = z.object({ status: z.enum(["success", "fail"]), summary: z.string().default("") });

  it("returns ok:true with the parsed, defaulted value", () => {
    const result = parseEnvelope('```json\n{"status":"success"}\n```', schema);
    expect(result).toEqual({ ok: true, value: { status: "success", summary: "" } });
  });

  it("returns ok:false with a readable error when no JSON is found", () => {
    const result = parseEnvelope("no json here", schema);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("no JSON object found");
  });

  it("returns ok:false with a readable error when the JSON fails schema validation", () => {
    const result = parseEnvelope('{"status":"maybe"}', schema);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("status");
  });
});
