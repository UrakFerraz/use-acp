import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { NewioClient } from "@/lib/newio/api";
import { type NewioSource, NewioSync } from "@/lib/newio/store";
import type {
  NewioAgent,
  NewioConfigOptions,
  NewioLiveSession,
  NewioLiveState,
  NewioRuntime,
} from "../../../../backend/src/newio/contract.ts";
import { NewioProvider } from "../newio-context";
import { RuntimeTab } from "./runtime-tab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The switch measures itself, which the test DOM can't
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

// The folder picker talks to the filesystem API; the runtime form only needs its value
vi.mock("@/components/workspace-folder", () => ({ WorkspaceFolder: () => null }));

const OPTIONS: NewioConfigOptions = {
  models: [
    { value: "opus", name: "Opus" },
    { value: "haiku", name: "Haiku" },
  ],
  efforts: { opus: [{ value: "high", name: "High" }] },
};

function agentWith(runtime: Partial<NewioRuntime>): NewioAgent {
  return {
    id: "a1",
    kind: "agent",
    username: "helper",
    display_name: "Helper",
    owner_id: "owner",
    runtime: {
      type: "claude-code",
      command: null,
      args: [],
      cwd: "/work",
      session_mode: "isolated",
      env: {},
      desired_state: "stopped",
      status: "stopped",
      detail: null,
      agent_info: null,
      updated_at: "2026-06-24T09:00:00.000Z",
      ...runtime,
    },
  } as NewioAgent;
}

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

async function render(agent: NewioAgent, live?: NewioLiveState) {
  const saveRuntime = vi.fn().mockResolvedValue({ agent });
  const client = { saveRuntime } as unknown as NewioClient;
  const sync = new NewioSync({ viewerId: "owner", readOnly: false } as NewioSource);
  if (live) sync.store.setState({ agentLive: { [agent.id]: live } });
  await act(async () => {
    root.render(
      <NewioProvider sync={sync} client={client}>
        <RuntimeTab agent={agent} />
      </NewioProvider>,
    );
  });
  return saveRuntime;
}

const field = (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`);

async function type(element: Element | null, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true }));
  });
}

describe("the Runtime tab's model and effort", () => {
  test("are typed until the program has reported what it offers", async () => {
    const saveRuntime = await render(agentWith({}));
    expect(field("Model")?.tagName).toBe("INPUT");
    expect(field("Effort")?.tagName).toBe("INPUT");
    await type(field("Model"), " opus ");
    await submit();
    expect(saveRuntime).toHaveBeenCalledWith("a1", {
      type: "claude-code",
      command: null,
      args: [],
      cwd: "/work",
      session_mode: "isolated",
      env: {},
      model: "opus",
      effort: null,
      subagents: "agent",
      team_model: null,
      team_effort: null,
      permission_mode: null,
      coordinator: false,
    });
  });

  test("are picked from the program's lists, and saved as they were", async () => {
    const saveRuntime = await render(
      agentWith({ model: "opus", effort: "high", config_options: OPTIONS }),
    );
    expect(field("Model")?.tagName).toBe("BUTTON");
    expect(field("Effort")?.tagName).toBe("BUTTON");
    expect(field("Model")?.textContent).toContain("Opus");
    expect(field("Effort")?.textContent).toContain("High");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ model: "opus", effort: "high" });
  });

  test("save nothing when left not set", async () => {
    const saveRuntime = await render(agentWith({ config_options: OPTIONS }));
    expect(field("Model")?.textContent).toContain("Not set");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ model: null, effort: null });
  });

  test("keep a saved model the program did not list", async () => {
    const saveRuntime = await render(agentWith({ model: "sonnet", config_options: OPTIONS }));
    expect(field("Model")?.textContent).toContain("sonnet");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ model: "sonnet" });
  });

  test("have no effort to pick when the program offers none", async () => {
    await render(agentWith({ config_options: { models: OPTIONS.models, efforts: {} } }));
    expect((field("Effort") as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain("offers no separate effort level");
  });

  test("go back to typing when the command no longer matches the saved program", async () => {
    await render(agentWith({ model: "opus", config_options: OPTIONS }));
    await type(container.querySelector("#runtime-command"), "/opt/other-agent");
    expect(field("Model")?.tagName).toBe("INPUT");
    expect((field("Model") as HTMLInputElement).value).toBe("opus");
  });

  test("are cleared when another program is chosen", async () => {
    const saveRuntime = await render(
      agentWith({ model: "opus", effort: "high", config_options: OPTIONS }),
    );
    // Radix mirrors each select in a native one inside a form; the first is the agent program
    const program = container.querySelector("select");
    await act(async () => {
      if (program) program.value = "codex";
      program?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(field("Model")?.tagName).toBe("INPUT");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({
      type: "codex",
      model: null,
      effort: null,
    });
  });

  test("show what each of the agent's sessions is running on", async () => {
    const session = (patch: Partial<NewioLiveSession>): NewioLiveSession => ({
      route_key: "conv:a",
      kind: "conversation",
      conversation_id: null,
      status: "idle",
      context: null,
      queued: 0,
      model: { current: "opus", options: [] },
      effort: { current: "high", options: [] },
      mode: null,
      commands: [],
      last_activity_at: "2026-06-24T09:00:00.000Z",
      ...patch,
    });
    await render(agentWith({ model: "opus", effort: "high" }), {
      agent_id: "a1",
      status: "running",
      session_mode: "isolated",
      sessions: [
        session({}),
        session({ route_key: "conv:b", model: { current: "haiku", options: [] }, pick: "haiku" }),
      ],
      updated_at: "2026-06-24T09:00:00.000Z",
    });
    const rows = [...container.querySelectorAll('[aria-label="Sessions"] li')].map(
      (row) => row.textContent,
    );
    expect(rows).toEqual(["conv:aopus · high", "conv:bhaiku · highpicked in conversation"]);
  });

  test("list no sessions for an agent that isn't running", async () => {
    await render(agentWith({}));
    expect(container.querySelector('[aria-label="Sessions"]')).toBeNull();
  });
});

describe("the Runtime tab's coordinator switch", () => {
  const checked = () => field("Coordinator")?.getAttribute("aria-checked");

  test("is off unless saved otherwise, and saved with the rest", async () => {
    const saveRuntime = await render(agentWith({}));
    expect(checked()).toBe("false");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ coordinator: false });
  });

  test("is saved on once switched", async () => {
    const saveRuntime = await render(agentWith({}));
    await act(async () => field("Coordinator")?.click());
    expect(checked()).toBe("true");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ coordinator: true });
  });

  test("shows a saved coordinator, and saves it as it was", async () => {
    const saveRuntime = await render(agentWith({ coordinator: true }));
    expect(checked()).toBe("true");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ coordinator: true });
  });
});

describe("the Runtime tab's sub-agents", () => {
  test("are the agent's call unless saved otherwise, and saved with the rest", async () => {
    const saveRuntime = await render(agentWith({}));
    expect(field("Sub-agents")?.textContent).toContain("Agent decides");
    expect(field("Team model")).toBeNull();
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({
      subagents: "agent",
      team_model: null,
      team_effort: null,
    });
  });

  test("as a team take a model, and an effort only where the program has one", async () => {
    const saveRuntime = await render(agentWith({ subagents: "team", team_model: "haiku" }));
    expect((field("Team model") as HTMLInputElement).value).toBe("haiku");
    // Claude Code sets a sub-agent's effort only in its own definition
    expect((field("Team effort") as HTMLInputElement).disabled).toBe(true);
    expect(container.textContent).toContain("takes this when it opens");
    await type(field("Team model"), "sonnet");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({
      subagents: "team",
      team_model: "sonnet",
    });
  });

  test("take an effort too on a program that has one, from its next start", async () => {
    await render(agentWith({ type: "codex", subagents: "team" }));
    expect((field("Team effort") as HTMLInputElement).disabled).toBe(false);
    expect(container.textContent).toContain("when the agent next starts");
  });

  test("cannot be changed for a program that decides by itself", async () => {
    await render(agentWith({ type: "agy" }));
    expect((field("Sub-agents") as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain("decides about sub-agents by itself");
  });

  test("fall back to the agent's call when another program can't do the same", async () => {
    const saveRuntime = await render(agentWith({ subagents: "off" }));
    const program = container.querySelector("select");
    await act(async () => {
      if (program) program.value = "agy";
      program?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ type: "agy", subagents: "agent" });
  });

  test("as a team pick from the program's lists once it has reported them", async () => {
    const saveRuntime = await render(
      agentWith({
        type: "codex",
        subagents: "team",
        team_model: "haiku",
        config_options: {
          models: OPTIONS.models,
          efforts: { haiku: [{ value: "low", name: "Low" }] },
        },
      }),
    );
    expect(field("Team model")?.tagName).toBe("BUTTON");
    expect(field("Team model")?.textContent).toContain("Haiku");
    expect(field("Team effort")?.tagName).toBe("BUTTON");
    // Radix mirrors each select in a native one: the team's effort is the last
    const selects = container.querySelectorAll("select");
    const effort = selects[selects.length - 1];
    expect([...(effort?.options ?? [])].map((o) => o.value)).toEqual(["__not_set__", "low"]);
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({
      team_model: "haiku",
      team_effort: null,
    });
  });

  test("as a team show an unset model as the agent's own", async () => {
    await render(agentWith({ subagents: "team", config_options: OPTIONS }));
    expect(field("Team model")?.textContent).toContain("Same as the agent");
  });
});

describe("the Runtime tab's permissions", () => {
  const MODES = [
    { value: "default", name: "Manual" },
    { value: "plan", name: "Plan" },
  ];
  const reported = { ...OPTIONS, modes: MODES };

  test("are typed until the program has reported its modes", async () => {
    const saveRuntime = await render(agentWith({ config_options: OPTIONS }));
    expect(field("Permissions")?.tagName).toBe("INPUT");
    await type(field("Permissions"), "plan");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ permission_mode: "plan" });
  });

  test("are picked from the program's modes, and saved as they were", async () => {
    const saveRuntime = await render(
      agentWith({ permission_mode: "plan", config_options: reported }),
    );
    expect(field("Permissions")?.tagName).toBe("BUTTON");
    expect(field("Permissions")?.textContent).toContain("Plan");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ permission_mode: "plan" });
  });

  test("save nothing when left not set, and keep a saved mode the program did not list", async () => {
    const unset = await render(agentWith({ config_options: reported }));
    expect(field("Permissions")?.textContent).toContain("Not set");
    await submit();
    expect(unset.mock.calls[0]?.[1]).toMatchObject({ permission_mode: null });
    act(() => root.unmount());
    root = createRoot(container);
    await render(agentWith({ permission_mode: "auto", config_options: reported }));
    expect(field("Permissions")?.textContent).toContain("auto");
  });

  test("are cleared when another program is chosen", async () => {
    const saveRuntime = await render(
      agentWith({ permission_mode: "plan", config_options: reported }),
    );
    const program = container.querySelector("select");
    await act(async () => {
      if (program) program.value = "codex";
      program?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(field("Permissions")?.tagName).toBe("INPUT");
    await submit();
    expect(saveRuntime.mock.calls[0]?.[1]).toMatchObject({ type: "codex", permission_mode: null });
  });

  test("show the mode each session is in", async () => {
    await render(agentWith({}), {
      agent_id: "a1",
      status: "running",
      session_mode: "isolated",
      sessions: [
        {
          route_key: "hub",
          kind: "hub",
          conversation_id: null,
          status: "idle",
          context: null,
          queued: 0,
          model: { current: "opus", options: [] },
          mode: { current: "plan", options: MODES },
          commands: [],
          last_activity_at: "2026-06-24T09:00:00.000Z",
        },
      ],
      updated_at: "2026-06-24T09:00:00.000Z",
    });
    expect(container.querySelector('[aria-label="Sessions"] li')?.textContent).toBe(
      "hubopus · plan",
    );
  });
});
