import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatAttachments, imageBlocks, saveAttachments, withAttachments } from "./attachments.ts";

let workspace: string;
let sessionDir: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "factory-attachments-"));
  sessionDir = join(workspace, ".factory", "sessions", "ab12cd34");
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe("saveAttachments", () => {
  it("writes each image block as a numbered file and returns workspace-relative paths", () => {
    const images = imageBlocks([
      { type: "text", text: "make the hero look like this" },
      { type: "image", mimeType: "image/png", data: png.toString("base64") },
      { type: "image", mimeType: "image/jpeg", data: png.toString("base64") },
    ]);
    const paths = saveAttachments(images, sessionDir, workspace);
    expect(paths).toEqual([
      ".factory/sessions/ab12cd34/attachments/01.png",
      ".factory/sessions/ab12cd34/attachments/02.jpg",
    ]);
    expect(readFileSync(join(workspace, paths[0] ?? ""))).toEqual(png);
  });

  it("passes on an image that only has a uri, and writes nothing for a text-only prompt", () => {
    const linked = saveAttachments(
      [{ type: "image", mimeType: "image/png", data: "", uri: "https://example.com/ref.png" }],
      sessionDir,
      workspace,
    );
    expect(linked).toEqual(["https://example.com/ref.png"]);
    rmSync(sessionDir, { recursive: true, force: true });
    expect(
      saveAttachments(imageBlocks([{ type: "text", text: "hi" }]), sessionDir, workspace),
    ).toEqual([]);
    expect(existsSync(join(sessionDir, "attachments"))).toBe(false);
  });
});

describe("withAttachments", () => {
  it("leaves a request without attachments exactly as it was", () => {
    expect(withAttachments("add a footer", [])).toBe("add a footer");
    expect(formatAttachments([])).toBe("(none)");
  });

  it("appends the attached files to the request every role sees", () => {
    const request = withAttachments("add a footer\n", [".factory/sessions/x/attachments/01.png"]);
    expect(request).toMatch(/^add a footer\n\n## Attachments\n/);
    expect(request).toContain("- .factory/sessions/x/attachments/01.png");
  });
});
