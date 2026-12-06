import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PromptImage } from "@/lib/prompt-images";
import { ChatComposer } from "./chat-composer";

// React only flushes effects and updates synchronously inside act() when told it's a test
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const image: PromptImage = {
  id: "img-1",
  name: "hero.png",
  mimeType: "image/png",
  data: "QUFBQQ==",
  previewUrl: "data:image/png;base64,QUFBQQ==",
};

function renderComposer(props: Partial<Parameters<typeof ChatComposer>[0]> = {}) {
  const handlers = { onSend: vi.fn(), onAddImages: vi.fn(), onRemoveImage: vi.fn() };
  act(() =>
    root.render(
      <ChatComposer
        value=""
        onChange={() => {}}
        onCancel={() => {}}
        isPrompting={false}
        isCancelling={false}
        availableCommands={[]}
        onInsertCommand={() => {}}
        sessionMode={null}
        onSetMode={() => {}}
        isSettingMode={false}
        {...handlers}
        {...props}
      />,
    ),
  );
  return handlers;
}

function paste(files: File[]) {
  const textarea = container.querySelector("textarea");
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files } });
  act(() => {
    textarea?.dispatchEvent(event);
  });
  return event;
}

const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

describe("ChatComposer images", () => {
  it("offers nothing for an agent that does not take images", () => {
    const { onAddImages } = renderComposer({ acceptsImages: false, images: [image] });
    expect(button("Attach images")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    const event = paste([new File(["x"], "shot.png", { type: "image/png" })]);
    expect(onAddImages).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(button("Send")?.disabled).toBe(true);
  });

  it("takes a pasted screenshot as an image, not as text", () => {
    const { onAddImages } = renderComposer({ acceptsImages: true });
    expect(button("Attach images")).not.toBeNull();
    const shot = new File(["x"], "shot.png", { type: "image/png" });
    const event = paste([shot]);
    expect(onAddImages).toHaveBeenCalledWith([shot]);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves a plain-text paste alone", () => {
    const { onAddImages } = renderComposer({ acceptsImages: true });
    const event = paste([]);
    expect(onAddImages).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("shows the attached images, lets one be removed, and sends images without text", () => {
    const { onRemoveImage, onSend } = renderComposer({ acceptsImages: true, images: [image] });
    expect(container.querySelector("img")?.getAttribute("alt")).toBe("hero.png");
    act(() => button("Remove hero.png")?.click());
    expect(onRemoveImage).toHaveBeenCalledWith("img-1");
    expect(button("Send")?.disabled).toBe(false);
    act(() => button("Send")?.click());
    expect(onSend).toHaveBeenCalledOnce();
  });
});
