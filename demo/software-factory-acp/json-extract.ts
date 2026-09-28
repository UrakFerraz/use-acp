import type { z } from "zod";

// Matches a fenced code block, optionally tagged ```json, capturing its body. Global+multiline
// so every fence in the text can be walked and the LAST one that looks like an object wins —
// an agent often "thinks out loud" in earlier fences before landing on its final answer.
const FENCE_RE = /```(?:json)?\s*\n([\s\S]*?)```/g;

/**
 * Marks every character that sits inside a JSON string literal (including its delimiting
 * quotes), tracking escapes forward — the only direction escapes can be resolved unambiguously,
 * since an escaped quote can't be told apart from a real one by looking backward alone.
 */
function stringMask(text: string): boolean[] {
  const mask = new Array<boolean>(text.length).fill(false);
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      mask[i] = true;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      mask[i] = true;
    }
  }
  return mask;
}

/**
 * Finds the last `{...}` in the text that is brace-balanced and parses as JSON. For each `}`
 * from the end of the text backward, walks further backward counting braces (skipping any
 * inside a string, per the precomputed mask) until the count returns to zero — the `{` that
 * balances that particular `}`. Starting from the LAST `}` in the text finds that closing
 * brace's true, outermost opening `{` directly, so a JSON value containing nested objects
 * (e.g. an array of findings) doesn't get mistaken for just its last inner element.
 */
function scanBalancedObject(text: string): string | undefined {
  const mask = stringMask(text);
  for (let end = text.length - 1; end >= 0; end--) {
    if (text[end] !== "}" || mask[end]) continue;

    let depth = 0;
    let start = -1;
    for (let i = end; i >= 0; i--) {
      if (mask[i]) continue;
      if (text[i] === "}") depth++;
      else if (text[i] === "{") {
        depth--;
        if (depth === 0) {
          start = i;
          break;
        }
      }
    }
    if (start === -1) continue;

    const candidate = text.slice(start, end + 1);
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Not valid JSON ending at this `}`; try an earlier one.
    }
  }
  return undefined;
}

/**
 * Pulls the JSON object an agent's reply ends with, tolerating prose before/after and agents
 * that "think out loud" in earlier fenced blocks. Strategy, in order:
 *   1. The last fenced code block whose trimmed body starts with `{` (most reliable: it's
 *      literally what the prompt asked the agent to send).
 *   2. A backward brace-matching scan from the last `}` in the raw text.
 *   3. The naive substring from the first `{` to the last `}`, as a last resort.
 */
export function extractJsonObject(text: string): unknown {
  const fences = [...text.matchAll(FENCE_RE)];
  for (let i = fences.length - 1; i >= 0; i--) {
    const body = fences[i]?.[1]?.trim();
    if (body?.startsWith("{")) {
      try {
        return JSON.parse(body);
      } catch {
        // fall through to the next fence, or the brace scanner below
      }
    }
  }

  const scanned = scanBalancedObject(text);
  if (scanned !== undefined) return JSON.parse(scanned);

  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first !== -1 && last !== -1 && last > first) {
    try {
      return JSON.parse(text.slice(first, last + 1));
    } catch {
      // fall through to the final error
    }
  }

  throw new Error("no JSON object found in response");
}

export type ParseResult<S extends z.ZodType> =
  | { ok: true; value: z.infer<S> }
  | { ok: false; error: string };

/** Extracts and validates an envelope in one call, turning any failure into a readable string. */
export function parseEnvelope<S extends z.ZodType>(text: string, schema: S): ParseResult<S> {
  let candidate: unknown;
  try {
    candidate = extractJsonObject(text);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  const result = schema.safeParse(candidate);
  if (result.success) return { ok: true, value: result.data };

  const issues = result.error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return { ok: false, error: `envelope failed validation: ${issues}` };
}
