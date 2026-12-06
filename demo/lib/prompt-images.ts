import type { ContentBlock } from "@agentclientprotocol/sdk";

/**
 * Images attached in the chat composer (pasted, dropped or picked), sent as ACP `image` blocks
 * to agents whose `promptCapabilities.image` says they take them -- the Software Factory saves
 * them as files for its roles (software-factory-acp/attachments.ts).
 */

export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGES = 8;

export interface PromptImage {
  id: string;
  name: string;
  mimeType: string;
  /** Base64, without the data: prefix (ACP's `image.data`) */
  data: string;
  /** A data: URL for the thumbnail */
  previewUrl: string;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error(`could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

let nextId = 0;

/** Reads one image file into what the composer shows and the prompt sends. */
export async function readPromptImage(file: File): Promise<PromptImage> {
  const previewUrl = await readDataUrl(file);
  nextId += 1;
  return {
    id: `img-${nextId}`,
    name: file.name || `image ${nextId}`,
    mimeType: file.type,
    data: previewUrl.slice(previewUrl.indexOf(",") + 1),
    previewUrl,
  };
}

/**
 * Which of `files` can be attached next to `current`: accepted types, under the size limit, up to
 * MAX_IMAGES in all. The rest come back as one line each, for a toast.
 */
export function acceptImageFiles(
  current: number,
  files: Iterable<File>,
): { accepted: File[]; rejected: string[] } {
  const accepted: File[] = [];
  const rejected: string[] = [];
  for (const file of files) {
    const name = file.name || "image";
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      // Pasted text arrives as files too on some browsers: only images are worth a word
      if (file.type.startsWith("image/")) rejected.push(`${name}: ${file.type} is not supported`);
    } else if (file.size > MAX_IMAGE_BYTES) {
      rejected.push(`${name} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`);
    } else if (current + accepted.length >= MAX_IMAGES) {
      rejected.push(`${name}: at most ${MAX_IMAGES} images per message`);
    } else {
      accepted.push(file);
    }
  }
  return { accepted, rejected };
}

/** The prompt to send: the text (when there is any), then each image. */
export function promptBlocks(text: string, images: readonly PromptImage[]): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  if (text.trim()) blocks.push({ type: "text", text });
  for (const image of images)
    blocks.push({ type: "image", mimeType: image.mimeType, data: image.data });
  return blocks;
}
