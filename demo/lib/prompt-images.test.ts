import { describe, expect, it } from "vitest";
import {
  acceptImageFiles,
  MAX_IMAGE_BYTES,
  MAX_IMAGES,
  promptBlocks,
  readPromptImage,
} from "./prompt-images";

const file = (name: string, type: string, size = 4) =>
  new File([new Uint8Array(size).fill(65)], name, { type });

describe("readPromptImage", () => {
  it("reads a file as base64 with a thumbnail URL", async () => {
    const image = await readPromptImage(file("hero.png", "image/png"));
    expect(image).toMatchObject({ name: "hero.png", mimeType: "image/png", data: "QUFBQQ==" });
    expect(image.previewUrl).toBe("data:image/png;base64,QUFBQQ==");
  });
});

describe("acceptImageFiles", () => {
  it("keeps supported images and names the ones it turns away", () => {
    const big = file("huge.png", "image/png");
    Object.defineProperty(big, "size", { value: MAX_IMAGE_BYTES + 1 });
    const { accepted, rejected } = acceptImageFiles(0, [
      file("a.png", "image/png"),
      file("b.tiff", "image/tiff"),
      big,
      file("notes.txt", "text/plain"),
    ]);
    expect(accepted.map((f) => f.name)).toEqual(["a.png"]);
    expect(rejected).toEqual([
      "b.tiff: image/tiff is not supported",
      "huge.png is larger than 10 MB",
    ]);
  });

  it("stops at the per-message limit", () => {
    const { accepted, rejected } = acceptImageFiles(MAX_IMAGES - 1, [
      file("a.png", "image/png"),
      file("b.png", "image/png"),
    ]);
    expect(accepted).toHaveLength(1);
    expect(rejected).toEqual([`b.png: at most ${MAX_IMAGES} images per message`]);
  });
});

describe("promptBlocks", () => {
  it("sends text alone exactly as before", () => {
    expect(promptBlocks("hello", [])).toEqual([{ type: "text", text: "hello" }]);
  });

  it("puts the images after the text, and allows images without text", async () => {
    const image = await readPromptImage(file("a.png", "image/png"));
    expect(promptBlocks("like this", [image])).toEqual([
      { type: "text", text: "like this" },
      { type: "image", mimeType: "image/png", data: image.data },
    ]);
    expect(promptBlocks("  ", [image])).toEqual([
      { type: "image", mimeType: "image/png", data: image.data },
    ]);
  });
});
