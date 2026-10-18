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
import { MembersSheet } from "./members-sheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The folder picker checks paths with the backend; here it hands back one folder when clicked
vi.mock("@/components/workspace-folder", () => ({
  WorkspaceFolder: ({
    label,
    value,
    onApply,
  }: {
    label: string;
    value: string;
    onApply: (path: string) => void;
  }) => (
    <button type="button" aria-label={label} data-value={value} onClick={() => onApply("/srv/app")}>
      pick
    </button>
  ),
}));

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const member = (
  id: string,
  kind: "human" | "agent" = "human",
  role: "admin" | "member" = "member",
): NewioMember => ({
  id,
  kind,
  username: id,
  display_name: id,
  bio: "",
  role,
  avatar_url: null,
  owner_id: kind === "agent" ? "owner" : null,
  created_at: "2026-06-22T00:00:00.000Z",
  can_send: true,
  notify: "all",
  show_thoughts: false,
  show_tool_calls: false,
});

function conversation(
  overrides: Partial<NewioConversation> & { role?: "admin" | "member" } = {},
): NewioConversation {
  const { role = "admin", ...rest } = overrides;
  return {
    id: "g1",
    kind: "group",
    title: "Reverse Engineering",
    owner_id: "owner",
    created_at: "2026-06-24T09:00:00.000Z",
    last_message_at: "2026-06-24T09:00:00.000Z",
    working_dir: null,
    members: [member("owner", "human", role), member("cleo", "agent"), member("daniel")],
    me: {
      role,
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
    ...rest,
  };
}

let container: HTMLDivElement;
let root: Root;
let setWorkingDir: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setWorkingDir = vi.fn(async () => ({}));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(
  shown: NewioConversation,
  sessionMode: "chat-shared" | "shared" = "chat-shared",
) {
  const source: NewioSource = {
    viewerId: "owner",
    readOnly: false,
    conversations: async () => [shown],
    conversation: async () => shown,
    messages: async () => ({ messages: [], next_before: null }),
    contacts: async () => [],
    friendRequests: async () => ({ incoming: [], outgoing: [] }),
    streamUrl: () => "",
    attachmentUrl: () => "",
  };
  const sync = new NewioSync(source);
  sync.store.setState({
    status: "ready",
    conversations: { [shown.id]: shown },
    agents: {
      cleo: {
        ...member("cleo", "agent"),
        runtime: { session_mode: sessionMode },
      } as unknown as NewioAgent,
    },
  });
  const client = { setWorkingDir } as unknown as NewioClient;
  await act(async () => {
    root.render(
      <NewioProvider sync={sync} client={client}>
        <MembersSheet conversation={shown} open onOpenChange={() => {}} />
      </NewioProvider>,
    );
  });
}

const picker = () =>
  document.body.querySelector<HTMLButtonElement>('[aria-label="Folder its agents work in"]');
const button = (text: string) =>
  [...document.body.querySelectorAll("button")].find((b) => b.textContent === text);

describe("a conversation's working directory", () => {
  test("an admin picks a folder for its agents", async () => {
    await render(conversation());
    expect(document.body.textContent).toContain("Each agent works in its own folder");
    expect(button("Use each agent's own folder")).toBeUndefined();
    await act(async () => picker()?.click());
    expect(setWorkingDir).toHaveBeenCalledWith("g1", "/srv/app");
  });

  test("once set, it can be put back to each agent's own folder", async () => {
    await render(conversation({ working_dir: "/home/owner/app" }));
    expect(picker()?.dataset.value).toBe("/home/owner/app");
    await act(async () => button("Use each agent's own folder")?.click());
    expect(setWorkingDir).toHaveBeenCalledWith("g1", null);
  });

  test("the human whose agent made the group sets it too", async () => {
    await render(conversation({ role: "member", owner_id: "cleo" }));
    expect(picker()).not.toBeNull();
  });

  test("a plain member only sees it", async () => {
    await render(conversation({ role: "member", owner_id: "daniel", working_dir: "/srv/app" }));
    expect(picker()).toBeNull();
    expect(document.body.textContent).toContain("/srv/app");
  });

  test("an agent with one shared session is named as keeping its own folder", async () => {
    await render(conversation({ working_dir: "/srv/app" }), "shared");
    expect(document.body.textContent).toContain(
      "cleo runs one shared session and keeps its own folder",
    );
  });

  test("a DM has none", async () => {
    await render(
      conversation({ kind: "dm", title: null, members: [member("owner"), member("daniel")] }),
    );
    expect(document.body.textContent).not.toContain("Working directory");
  });
});
