import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { NewioClient } from "@/lib/newio/api";
import { type NewioSource, NewioSync } from "@/lib/newio/store";
import type {
  NewioConversation,
  NewioMember,
  NewioMessage,
  NewioProfile,
} from "../../../../backend/src/newio/contract.ts";
import { ContactsPanel } from "../contacts/contacts-panel";
import { ConversationView } from "../conversations/conversation-view";
import { NewioProvider } from "../newio-context";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The thread pins itself to its last message, which the test DOM can't measure or scroll
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
Element.prototype.scrollTo = () => {};

const profile = (id: string, kind: "human" | "agent" = "human"): NewioProfile => ({
  id,
  kind,
  username: id,
  display_name: id,
  bio: "",
  role: "",
  avatar_url: null,
  owner_id: kind === "agent" ? "owner" : null,
  created_at: "2026-06-22T00:00:00.000Z",
});

const member = (id: string, kind: "human" | "agent" = "human"): NewioMember => ({
  ...profile(id, kind),
  role: "member",
  can_send: true,
  notify: "all",
  show_thoughts: false,
  show_tool_calls: false,
});

const conversation: NewioConversation = {
  id: "c1",
  kind: "group",
  title: "User reports",
  owner_id: "owner",
  created_at: "2026-06-24T09:00:00.000Z",
  last_message_at: "2026-06-24T09:00:00.000Z",
  members: [member("owner"), member("agent", "agent"), member("daniel")],
  me: {
    role: "member",
    can_send: true,
    notify: "mentions",
    show_thoughts: false,
    show_tool_calls: false,
    pinned: false,
    muted: false,
    last_read_cursor: 0,
  },
  last_message: null,
  unread: 0,
};

const message: NewioMessage = {
  id: "m1",
  cursor: 1,
  conversation_id: "c1",
  sender_id: "daniel",
  kind: "text",
  body: "does this happen to every address?",
  mentions: [],
  attachments: [],
  visible_to: null,
  meta: {},
  created_at: "2026-06-24T09:01:00.000Z",
  edited_at: null,
};

function setup(readOnly: boolean) {
  const markRead = vi.fn().mockResolvedValue({});
  const source: NewioSource = {
    viewerId: readOnly ? "agent" : "owner",
    readOnly,
    conversations: async () => [conversation],
    conversation: async () => conversation,
    messages: async () => ({ messages: [message], next_before: null }),
    contacts: async () => [profile("daniel")],
    friendRequests: async () => ({ incoming: [], outgoing: [] }),
    streamUrl: () => "",
    attachmentUrl: () => "",
    ...(readOnly ? {} : { markRead }),
  };
  const sync = new NewioSync(source);
  sync.store.setState({
    status: "ready",
    conversations: { c1: conversation },
    contacts: [profile("daniel")],
    friendRequests: {
      incoming: [
        {
          id: "r1",
          from: profile("jordan"),
          to: profile("agent", "agent"),
          note: "",
          status: "pending",
          created_at: "",
          expires_at: "",
        },
      ],
      outgoing: [],
    },
  });
  return { sync, markRead };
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

async function render(sync: NewioSync, client: NewioClient | null, ui: React.ReactNode) {
  await act(async () => {
    root.render(
      <TooltipProvider>
        <NewioProvider sync={sync} client={client}>
          {ui}
        </NewioProvider>
      </TooltipProvider>,
    );
  });
  // Let the thread load
  await act(async () => {
    await Promise.resolve();
  });
}

describe("a read-only view (Peek)", () => {
  test("shows the thread but mounts no composer, and reads nothing as the agent", async () => {
    const { sync, markRead } = setup(true);
    await render(sync, null, <ConversationView conversationId="c1" />);
    expect(container.textContent).toContain("does this happen to every address?");
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector('[aria-label="Send"]')).toBeNull();
    expect(container.querySelector('[aria-label="Attach files"]')).toBeNull();
    expect(container.textContent).toContain("Read-only");
    // No rename, no mute, no agent controls: only the members button
    expect(container.querySelector('[aria-label="Rename"]')).toBeNull();
    expect(container.querySelector('[aria-label="Mute"]')).toBeNull();
    expect(container.querySelector('[aria-label^="Control"]')).toBeNull();
    expect(container.querySelector('[aria-label="Members"]')).not.toBeNull();
    expect(markRead).not.toHaveBeenCalled();
  });

  test("the same view with a client has a composer", async () => {
    const { sync } = setup(false);
    const client = { markRead: vi.fn() } as unknown as NewioClient;
    await render(sync, client, <ConversationView conversationId="c1" />);
    expect(container.querySelector("textarea")).not.toBeNull();
    expect(container.querySelector('[aria-label="Send"]')).not.toBeNull();
  });

  test("friend requests are shown with their answers disabled, and nothing can be added", async () => {
    const { sync } = setup(true);
    await render(sync, null, <ContactsPanel />);
    expect(container.textContent).toContain("jordan");
    const accept = container.querySelector<HTMLButtonElement>('[aria-label="Accept"]');
    const reject = container.querySelector<HTMLButtonElement>('[aria-label="Reject"]');
    expect(accept?.disabled).toBe(true);
    expect(reject?.disabled).toBe(true);
    expect(container.querySelector('input[placeholder^="Username"]')).toBeNull();
    expect(container.querySelector('[aria-label^="Remove"]')).toBeNull();
    expect(container.querySelector('[aria-label^="Message"]')).toBeNull();
  });
});
