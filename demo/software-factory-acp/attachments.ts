import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PromptRequest } from "@agentclientprotocol/sdk";

/**
 * Images sent with a factory request (screenshots, inspirations, references). ACP carries them
 * as base64 `image` blocks, which no factory role can be handed directly -- members talk text --
 * so they become files in the run's session folder and the request names their paths. A role
 * that can read images (Claude's Read) opens them from there.
 */

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};

type ImageBlock = Extract<PromptRequest["prompt"][number], { type: "image" }>;

/** The prompt's image blocks, in order. */
export function imageBlocks(prompt: PromptRequest["prompt"]): ImageBlock[] {
  return prompt.filter((block): block is ImageBlock => block.type === "image");
}

/**
 * Writes each image block to `<sessionDir>/attachments/NN.<ext>` and returns the paths relative
 * to the workspace, as the agents (whose cwd is the workspace) should open them. A block with no
 * inline data (only a `uri`) is passed on as that uri.
 */
export function saveAttachments(
  images: ImageBlock[],
  sessionDir: string,
  workspace: string,
): string[] {
  if (images.length === 0) return [];
  const dir = join(sessionDir, "attachments");
  mkdirSync(dir, { recursive: true });
  return images.map((image, index) => {
    if (!image.data) return image.uri ?? `(image ${index + 1} had no data)`;
    const ext = EXTENSIONS[image.mimeType.toLowerCase()] ?? "bin";
    const path = join(dir, `${String(index + 1).padStart(2, "0")}.${ext}`);
    writeFileSync(path, Buffer.from(image.data, "base64"));
    return relative(workspace, path);
  });
}

/** The list rendered as {{attachments}} and appended to the request: "(none)" when empty. */
export function formatAttachments(paths: readonly string[]): string {
  if (paths.length === 0) return "(none)";
  return paths.map((path) => `- ${path}`).join("\n");
}

/** The request as every role sees it: the engineer's text, then the attached files, if any. */
export function withAttachments(request: string, paths: readonly string[]): string {
  if (paths.length === 0) return request;
  return `${request.trimEnd()}\n\n## Attachments\n\nImages the engineer attached to this request (paths relative to the workspace; open them to see them):\n\n${formatAttachments(paths)}\n`;
}
