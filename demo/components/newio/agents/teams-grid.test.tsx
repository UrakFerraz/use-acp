import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { NewioClient } from "@/lib/newio/api";
import { type NewioSource, NewioSync } from "@/lib/newio/store";
import type {
  NewioAgent,
  NewioConversation,
  NewioMember,
} from "../../../../backend/src/newio/contract.ts";
import { NewioProvider } from "../newio-context";
import { ConversationsTab } from "./conversations-tab";
import { TeamsGrid } from "./teams-grid";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Radix measures its controls, which the test DOM can't
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const member = (id: string, kind: "human" | "agent" = "agent"): NewioMember => ({
  id,
  kind,
  username: id,
  display_name: id,
  bio: "",
  role: "member",
  avatar_url: null,
  owner_id: kind === "agent" ? "owner" : null,
  created_at: "2026-06-22T00:00:00.000Z",
  can_send: true,
  notify: "mentions",
  show_thoughts: false,
  show_tool_calls: false,
});

const group = (id: string, title: string, members: string[]): NewioConversation => ({
  id,
  kind: "group",
  title,
  owner_id: "owner",
  created_at: "2026-06-24T09:00:00.000Z",
  last_message_at: "2026-06-24T09:00:00.000Z",
  members: [member("owner", "human"), ...members.map((id) => member(id))],
  me: {
    role: "admin",
    can_send: true,
    notify: "all",
    show_thoughts: false,
    show_tool_calls: false,
    pinned: false,
    muted: false,
    last_read_cursor: 0,
  },
  last_message: null,
  unread: 0,
});

const agent = (id: string, created: string): NewioAgent =>
  ({ ...member(id), created_at: created, runtime: null }) as unknown as NewioAgent;

const cleopatra = agent("cleopatra", "2026-06-01T00:00:00.000Z");
const frank = agent("frank", "2026-06-02T00:00:00.000Z");

let container: HTMLDivElement;
let root: Root;
// What the server holds: the client's calls change it, and a refresh reads it back
let server: Record<string, NewioConversation>;
let client: {
  addMembers: ReturnType<typeof vi.fn>;
  removeMember: ReturnType<typeof vi.fn>;
  agentConversations: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  server = {
    g1: group("g1", "Reverse Engineering", ["cleopatra"]),
    g2: group("g2", "Creative Design", []),
  };
  client = {
    addMembers: vi.fn(async (id: string, usernames: string[]) => {
      const conversation = server[id] as NewioConversation;
      server[id] = {
        ...conversation,
        members: [...conversation.members, ...usernames.map((name) => member(name))],
      };
      return { conversation: server[id] };
    }),
    removeMember: vi.fn(async (id: string, username: string) => {
      const conversation = server[id] as NewioConversation;
      server[id] = {
        ...conversation,
        members: conversation.members.filter((m) => m.username !== username),
      };
      return { ok: true };
    }),
    agentConversations: vi.fn(async () => ({ conversations: [] })),
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(ui: React.ReactNode) {
  const source: NewioSource = {
    viewerId: "owner",
    readOnly: false,
    conversations: async () => Object.values(server),
    conversation: async (id) => server[id] as NewioConversation,
    messages: async () => ({ messages: [], next_before: null }),
    contacts: async () => [],
    friendRequests: async () => ({ incoming: [], outgoing: [] }),
    streamUrl: () => "",
    attachmentUrl: () => "",
  };
  const sync = new NewioSync(source);
  sync.store.setState({
    status: "ready",
    conversations: { ...server },
    agents: { cleopatra, frank },
  });
  await act(async () => {
    root.render(
      <NewioProvider sync={sync} client={client as unknown as NewioClient}>
        {ui}
      </NewioProvider>,
    );
  });
}

const control = (label: string) => {
  const found = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`no control labelled ${label}`);
  return found;
};
const checked = (label: string) => control(label).getAttribute("aria-checked");

async function click(label: string) {
  await act(async () => {
    control(label).click();
  });
}

describe("the Teams grid", () => {
  test("has a box per agent and group, ticked where the agent is a member", async () => {
    await render(<TeamsGrid onOpenAgent={() => {}} />);
    expect(container.querySelectorAll('[role="checkbox"]')).toHaveLength(4);
    // Groups by title: Creative Design, then Reverse Engineering
    const headers = [...container.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headers.slice(1)).toEqual(["Creative Design1 member", "Reverse Engineering2 members"]);
    expect(checked("cleopatra in Reverse Engineering")).toBe("true");
    expect(checked("cleopatra in Creative Design")).toBe("false");
    expect(checked("frank in Reverse Engineering")).toBe("false");
  });

  test("ticking adds the agent and unticking removes it", async () => {
    await render(<TeamsGrid onOpenAgent={() => {}} />);

    await click("frank in Reverse Engineering");
    expect(client.addMembers).toHaveBeenCalledWith("g1", ["frank"]);
    expect(checked("frank in Reverse Engineering")).toBe("true");
    expect(container.textContent).toContain("3 members");

    await click("cleopatra in Reverse Engineering");
    expect(client.removeMember).toHaveBeenCalledWith("g1", "cleopatra");
    expect(checked("cleopatra in Reverse Engineering")).toBe("false");
  });

  test("a refused change says why and leaves the box as it was", async () => {
    client.addMembers.mockRejectedValueOnce(new Error("At most 200 members"));
    await render(<TeamsGrid onOpenAgent={() => {}} />);
    await click("frank in Creative Design");
    expect(container.textContent).toContain("At most 200 members");
    expect(checked("frank in Creative Design")).toBe("false");
  });

  test("an agent's name opens it", async () => {
    const onOpenAgent = vi.fn();
    await render(<TeamsGrid onOpenAgent={onOpenAgent} />);
    const name = [...container.querySelectorAll("tbody button")].find((button) =>
      button.textContent?.includes("frank"),
    ) as HTMLButtonElement;
    act(() => name.click());
    expect(onOpenAgent).toHaveBeenCalledWith("frank");
  });
});

describe("an agent's Groups list", () => {
  test("switches the agent in and out of each group", async () => {
    await render(<ConversationsTab agent={frank} />);
    expect(checked("In Reverse Engineering")).toBe("false");
    expect(checked("In Creative Design")).toBe("false");

    await click("In Creative Design");
    expect(client.addMembers).toHaveBeenCalledWith("g2", ["frank"]);
    expect(checked("In Creative Design")).toBe("true");

    await click("In Creative Design");
    expect(client.removeMember).toHaveBeenCalledWith("g2", "frank");
    expect(checked("In Creative Design")).toBe("false");
  });
});
