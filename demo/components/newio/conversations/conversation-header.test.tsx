import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { NewioClient } from "@/lib/newio/api";
import { type NewioSource, NewioSync } from "@/lib/newio/store";
import type {
  NewioAgent,
  NewioConversation,
  NewioMember,
} from "../../../../backend/src/newio/contract.ts";
import { NewioProvider } from "../newio-context";
import { ConversationHeader } from "./conversation-header";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The menus position themselves, which the test DOM can't measure
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const member = (id: string, kind: "human" | "agent", owner: string | null = null): NewioMember => ({
  id,
  kind,
  username: id,
  display_name: id,
  bio: "",
  role: "member",
  avatar_url: null,
  owner_id: owner,
  created_at: "2026-06-22T00:00:00.000Z",
  can_send: true,
  notify: "all",
  show_thoughts: false,
  show_tool_calls: false,
});

/** A group of `count` agents and the viewer; the last agent belongs to someone else */
function group(count: number): NewioConversation {
  const agents = Array.from({ length: count }, (_, index) =>
    member(`agent${index + 1}`, "agent", index === count - 1 && count > 1 ? "daniel" : "owner"),
  );
  return {
    id: "c1",
    kind: "group",
    title: "Reverse Engineer Anything",
    owner_id: "agent1",
    created_at: "2026-06-24T09:00:00.000Z",
    last_message_at: "2026-06-24T09:00:00.000Z",
    members: [...agents, member("owner", "human")],
    me: {
      role: "member",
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
  };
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

async function render(conversation: NewioConversation) {
  const source: NewioSource = {
    viewerId: "owner",
    readOnly: false,
    conversations: async () => [conversation],
    conversation: async () => conversation,
    messages: async () => ({ messages: [], next_before: null }),
    contacts: async () => [],
    friendRequests: async () => ({ incoming: [], outgoing: [] }),
    streamUrl: () => "",
    attachmentUrl: () => "",
  };
  const sync = new NewioSync(source);
  // The viewer's own agents are the ones it can control
  const own = conversation.members.filter((m) => m.kind === "agent" && m.owner_id === "owner");
  sync.store.setState({
    status: "ready",
    conversations: { c1: conversation },
    agents: Object.fromEntries(
      own.map((agent) => [
        agent.id,
        { ...agent, runtime: null, memory_enabled: false } as unknown as NewioAgent,
      ]),
    ),
  });
  const client = {} as NewioClient;
  await act(async () => {
    root.render(
      <TooltipProvider>
        <NewioProvider sync={sync} client={client}>
          <ConversationHeader conversation={conversation} onOpenMembers={() => {}} />
        </NewioProvider>
      </TooltipProvider>,
    );
  });
}

const controls = () => container.querySelectorAll('[aria-label^="Control "]');
const overflow = () => container.querySelector<HTMLButtonElement>('[aria-label$=" more agents"]');

describe("the header's agents", () => {
  test("past six, five are shown and the rest open from a +N list", async () => {
    await render(group(9));
    // agent9 is someone else's: shown without a control menu
    expect(controls()).toHaveLength(5);
    expect(overflow()?.textContent).toBe("+4");
    expect(overflow()?.getAttribute("aria-label")).toBe("4 more agents");

    await act(async () => {
      overflow()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const menu = document.body.querySelector('[role="menu"]');
    expect(menu?.textContent).toContain("agent6");
    expect(menu?.textContent).toContain("agent9");
    expect(menu?.textContent).not.toContain("agent5");
    // Your agents open their control menu from the list; someone else's is just a name
    const rows = [...(menu?.querySelectorAll('[role="menuitem"]') ?? [])].map(
      (row) => row.querySelector(".truncate")?.textContent,
    );
    expect(rows).toEqual(["agent6", "agent7", "agent8"]);
  });

  test("six fit without a list", async () => {
    await render(group(6));
    expect(container.querySelectorAll('[title="agent6"], [aria-label^="Control "]')).toHaveLength(
      6,
    );
    expect(overflow()).toBeNull();
  });

  test("a folder its agents work in shows beside the member count", async () => {
    await render({ ...group(1), working_dir: "/home/urak/dev/supps/fontend" });
    const folder = container.querySelector('[title^="Its agents work in"]');
    expect(folder?.getAttribute("title")).toBe("Its agents work in /home/urak/dev/supps/fontend");
    expect(folder?.textContent).toContain("/home/urak/dev/supps/fontend");

    await render(group(1));
    expect(container.querySelector('[title^="Its agents work in"]')).toBeNull();
  });

  test("a single agent is just its avatar", async () => {
    await render(group(1));
    expect(controls()).toHaveLength(1);
    expect(overflow()).toBeNull();
  });
});
