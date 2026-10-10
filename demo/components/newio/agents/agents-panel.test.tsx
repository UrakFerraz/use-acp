import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { NewioClient } from "@/lib/newio/api";
import { type NewioSource, NewioSync } from "@/lib/newio/store";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";
import { NewioProvider } from "../newio-context";
import { AgentsPanel } from "./agents-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The panel's two main panes have their own tests; here only the list beside them matters
vi.mock("./agent-detail", () => ({ AgentDetail: () => <p>the agent's detail</p> }));
vi.mock("./register-agent-form", () => ({ RegisterAgentForm: () => <p>register an agent</p> }));

const agent = (id: string, name: string): NewioAgent =>
  ({
    id,
    kind: "agent",
    username: id,
    display_name: name,
    avatar_url: null,
    owner_id: "owner",
    created_at: `2026-06-2${id.length}T00:00:00.000Z`,
    runtime: null,
  }) as NewioAgent;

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

function render(props: Partial<Parameters<typeof AgentsPanel>[0]> = {}) {
  const calls: string[] = [];
  const onSelect = vi.fn((id: string | null) => void calls.push(`select ${id}`));
  const sync = new NewioSync({ viewerId: "owner", readOnly: false } as NewioSource);
  sync.store.setState({ agents: { a: agent("a", "Alex"), bb: agent("bb", "Blair") } });
  act(() => {
    root.render(
      <NewioProvider sync={sync} client={{} as NewioClient}>
        <AgentsPanel agentId={null} tab="general" onSelect={onSelect} {...props} />
      </NewioProvider>,
    );
  });
  return { onSelect, calls };
}

const row = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("aside li button")].find((button) =>
    button.textContent?.includes(name),
  );

describe("the agents list", () => {
  test("picking an agent puts the list away, then opens the agent", () => {
    const picked = render({ listOpen: true, onListClose: () => void picked.calls.push("close") });
    act(() => row("Blair")?.click());
    expect(picked.calls).toEqual(["close", "select bb"]);
  });

  test("so does the button that registers another", () => {
    const picked = render({ listOpen: true, onListClose: () => void picked.calls.push("close") });
    act(() =>
      container.querySelector<HTMLButtonElement>('[aria-label="Register an agent"]')?.click(),
    );
    expect(picked.calls).toEqual(["close", "select null"]);
  });

  test("is put away on a narrow screen when the view says so", () => {
    render({ listOpen: false, onListClose: vi.fn() });
    expect(container.querySelector("aside")?.className).toContain("max-md:hidden");
    expect(container.textContent).toContain("register an agent");
  });

  test("without the view's say, shows and picks as it always did", () => {
    const { onSelect } = render();
    expect(container.querySelector("aside")?.className).not.toContain("max-md:hidden");
    act(() => row("Alex")?.click());
    expect(onSelect).toHaveBeenCalledWith("a");
  });
});
