import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NewioListPane } from "./newio-list-pane";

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

function render(open: boolean, onClose = vi.fn()) {
  act(() => {
    root.render(
      <NewioListPane open={open} onClose={onClose} className="flex flex-col">
        <p>the list</p>
      </NewioListPane>,
    );
  });
  return onClose;
}

const classes = () => [...(container.querySelector("aside")?.classList ?? [])];
const strip = () => container.querySelector<HTMLButtonElement>('[aria-label="Dismiss the list"]');

describe("the list pane", () => {
  test("is the same column as ever on a wide screen, open or closed", () => {
    for (const open of [true, false]) {
      render(open);
      expect(classes()).toEqual(
        expect.arrayContaining(["w-80", "shrink-0", "border-r", "bg-newio-pane", "flex"]),
      );
      expect(container.textContent).toContain("the list");
    }
  });

  test("on a narrow screen lies over the main pane, narrower, while open", () => {
    render(true);
    expect(classes()).toEqual(expect.arrayContaining(["max-md:absolute", "max-md:w-64"]));
    expect(classes()).not.toContain("max-md:hidden");
    // The strip of main pane beside it, which only a narrow screen shows
    expect(strip()?.className).toContain("md:hidden");
  });

  test("on a narrow screen is put away while closed, with nothing left to tap", () => {
    render(false);
    expect(classes()).toContain("max-md:hidden");
    expect(strip()).toBeNull();
  });

  test("closes on a tap beside it", () => {
    const onClose = render(true);
    act(() => strip()?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
