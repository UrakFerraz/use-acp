import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { NewioAvatar } from "./newio-avatar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agent = (avatar_url: string | null) => ({
  kind: "agent" as const,
  username: "alex-claude",
  display_name: "Alex Claude",
  avatar_url,
});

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

describe("NewioAvatar", () => {
  test("shows the picture, and the initials when there is none", () => {
    act(() => root.render(<NewioAvatar profile={agent("/api/newio/avatars/a.png")} />));
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/api/newio/avatars/a.png");

    act(() => root.render(<NewioAvatar profile={agent(null)} />));
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("AC");
  });

  test("falls back to the initials when the picture fails to load, until it changes", () => {
    act(() => root.render(<NewioAvatar profile={agent("/gone.png")} />));
    act(() => {
      container.querySelector("img")?.dispatchEvent(new Event("error"));
    });
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("AC");

    act(() => root.render(<NewioAvatar profile={agent("/new.png")} />));
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/new.png");
  });
});
