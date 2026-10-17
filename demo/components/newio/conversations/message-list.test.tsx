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
} from "../../../../backend/src/newio/contract.ts";
import { NewioProvider } from "../newio-context";
import { MessageList } from "./message-list";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

// The test DOM has no layout: every element is 1000px of content in a 400px window
const SCROLL_HEIGHT = 1000;
const CLIENT_HEIGHT = 400;
const BOTTOM = SCROLL_HEIGHT - CLIENT_HEIGHT;
// Like a browser: clamped to the bottom, and announced with a scroll event
const scrollTo = vi.fn(function (this: Element, options: ScrollToOptions) {
  this.scrollTop = Math.min(options.top ?? 0, BOTTOM);
  this.dispatchEvent(new Event("scroll"));
});
Element.prototype.scrollTo = scrollTo as unknown as Element["scrollTo"];

const member = (id: string, kind: "human" | "agent" = "human"): NewioMember => ({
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

const message = (
  id: string,
  sender: string,
  body: string,
  kind: NewioMessage["kind"] = "text",
): NewioMessage => ({
  id,
  cursor: Number(id.slice(1)),
  conversation_id: "c1",
  sender_id: sender,
  kind,
  body,
  mentions: [],
  attachments: [],
  visible_to: null,
  meta: {},
  created_at: "2026-06-24T09:01:00.000Z",
  edited_at: null,
});

let container: HTMLDivElement;
let root: Root;
let sync: NewioSync;

beforeEach(async () => {
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(SCROLL_HEIGHT);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(CLIENT_HEIGHT);
  scrollTo.mockClear();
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
  sync = new NewioSync(source);
  sync.store.setState({
    status: "ready",
    conversations: { c1: conversation },
    threads: {
      c1: {
        messages: [message("m1", "daniel", "does this happen to every address?")],
        nextBefore: null,
        loaded: true,
        loading: false,
      },
    },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const client = { markRead: vi.fn() } as unknown as NewioClient;
  await act(async () => {
    root.render(
      <TooltipProvider>
        <NewioProvider sync={sync} client={client}>
          <MessageList conversation={conversation} />
        </NewioProvider>
      </TooltipProvider>,
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const scroller = () => container.querySelector<HTMLDivElement>(".overflow-y-auto");
const jumpButton = () =>
  [...container.querySelectorAll("button")].find((button) =>
    /Jump to latest|New messages/.test(button.textContent ?? ""),
  );

function scrollUp() {
  const el = scroller();
  if (!el) throw new Error("no scroller");
  act(() => {
    el.scrollTop = 200;
    el.dispatchEvent(new Event("scroll"));
  });
}

function arrive(next: NewioMessage) {
  act(() => {
    sync.store.setState((state) => {
      const thread = state.threads.c1;
      if (!thread) return {};
      return { threads: { c1: { ...thread, messages: [...thread.messages, next] } } };
    });
  });
}

describe("the thread's place", () => {
  test("opens on the last message, with no jump button", () => {
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: SCROLL_HEIGHT }));
    expect(scroller()?.scrollTop).toBe(BOTTOM);
    expect(jumpButton()).toBeUndefined();
  });

  test("scrolling up shows a button back to the latest, which goes away once there", () => {
    scrollUp();
    expect(jumpButton()?.textContent).toContain("Jump to latest");

    scrollTo.mockClear();
    act(() => jumpButton()?.click());
    expect(scrollTo).toHaveBeenCalledWith({ top: SCROLL_HEIGHT, behavior: "smooth" });
    expect(jumpButton()).toBeUndefined();
  });

  test("a reply while reading further up says so, without moving the view", () => {
    scrollUp();
    scrollTo.mockClear();
    arrive(message("m2", "daniel", "only the new ones"));
    expect(jumpButton()?.textContent).toContain("New messages");
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scroller()?.scrollTop).toBe(200);
  });

  test("a hidden thought isn't news", () => {
    scrollUp();
    arrive(message("m2", "agent", "thinking it over", "thought"));
    expect(jumpButton()?.textContent).toContain("Jump to latest");
  });

  test("sending your own message jumps to it", () => {
    scrollUp();
    arrive(message("m2", "owner", "on it"));
    expect(scrollTo).toHaveBeenLastCalledWith(
      expect.objectContaining({ top: SCROLL_HEIGHT, behavior: "instant" }),
    );
    expect(jumpButton()).toBeUndefined();
  });

  test("back at the bottom, the next scroll up isn't news again", () => {
    scrollUp();
    arrive(message("m2", "daniel", "only the new ones"));
    act(() => {
      const el = scroller();
      if (!el) return;
      el.scrollTop = BOTTOM;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpButton()).toBeUndefined();
    scrollUp();
    expect(jumpButton()?.textContent).toContain("Jump to latest");
  });
});
