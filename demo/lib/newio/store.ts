import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  NewioActivity,
  NewioAgent,
  NewioConversation,
  NewioEvent,
  NewioFriendRequestsResponse,
  NewioLiveState,
  NewioMessage,
  NewioMessagesResponse,
  NewioProfile,
  NewioStreamEvent,
} from "../../../backend/src/newio/contract.ts";
import type { NewioClient } from "./api.ts";
import { mergeMessages } from "./grouping.ts";

/**
 * Where a Newio view reads from. The main view reads as the signed-in human; a Peek window reads
 * an agent's view through the owner-only Peek API. The components can't tell the difference,
 * and only the main view gets a client to write with.
 */
export interface NewioSource {
  /** Whose point of view this is */
  viewerId: string;
  readOnly: boolean;
  conversations(): Promise<NewioConversation[]>;
  conversation(id: string): Promise<NewioConversation>;
  messages(id: string, before?: number | null): Promise<NewioMessagesResponse>;
  contacts(): Promise<NewioProfile[]>;
  friendRequests(): Promise<NewioFriendRequestsResponse>;
  streamUrl(after: number | null): string;
  attachmentUrl(key: string, download?: boolean): string;
  /** Marks a conversation read; a read-only source never does (Peek leaves no trace) */
  markRead?(id: string, cursor: number): Promise<unknown>;
  /** The viewer's own agents; only a human's own view has them */
  agents?(): Promise<NewioAgent[]>;
  /** What the connector last reported for one of the viewer's agents */
  live?(agentId: string): Promise<NewioLiveState | null>;
  /** Which agents are working in which of the viewer's conversations right now */
  working?(): Promise<Array<{ agent_id: string; conversation_id: string }>>;
  /** Set by a Peek source: the agent being looked at, whose live state and activity it loads */
  peekAgentId?: string;
  /** What that agent did recently (Peek only) */
  activity?(): Promise<NewioActivity[]>;
}

/** The signed-in human's own view, read and written through the REST client */
export function selfSource(client: NewioClient): NewioSource {
  return {
    viewerId: client.accountId,
    readOnly: false,
    conversations: async () => (await client.conversations()).conversations,
    conversation: async (id) => (await client.conversation(id)).conversation,
    messages: (id, before) => client.messages(id, before),
    contacts: async () => (await client.contacts()).contacts,
    friendRequests: () => client.friendRequests(),
    streamUrl: client.streamUrl,
    attachmentUrl: client.attachmentUrl,
    markRead: (id, cursor) => client.markRead(id, cursor),
    agents: async () => (await client.agents()).agents,
    live: async (agentId) => (await client.agentLive(agentId)).live,
    working: async () => (await client.working()).working,
  };
}

export interface Thread {
  messages: NewioMessage[];
  /** Cursor to page older messages from; null once the beginning is loaded */
  nextBefore: number | null;
  loaded: boolean;
  loading: boolean;
}

export interface NewioState {
  status: "connecting" | "ready" | "error";
  error: string | null;
  /** The stream is attached and live */
  live: boolean;
  conversations: Record<string, NewioConversation>;
  threads: Record<string, Thread>;
  contacts: NewioProfile[];
  friendRequests: NewioFriendRequestsResponse;
  /** The conversation on screen, which doesn't count new messages as unread */
  activeConversationId: string | null;
  /** The viewer's own agents, by id (the Agents panel) */
  agents: Record<string, NewioAgent>;
  /**
   * Bumped when something a panel loads on its own changes, so it knows to reload: an agent's
   * memory, friend requests (an agent's too), and conversations (an agent's Conversations tab)
   */
  revision: { memory: Record<string, number>; friendRequests: number; conversations: number };
  /** Live state of the viewer's own running agents (the control menu) */
  agentLive: Record<string, NewioLiveState | null>;
  /** Agents working right now, by conversation (the "is working" line) */
  working: Record<string, string[]>;
  /** A peeked agent's recent activity, oldest first (Peek only) */
  activity: NewioActivity[];
}

export type NewioStore = StoreApi<NewioState>;

const EMPTY_THREAD: Thread = { messages: [], nextBefore: null, loaded: false, loading: false };

/** Kinds that count towards unread, as the backend counts them */
const COUNTS_UNREAD = new Set(["text", "system", "permission_request"]);

/** A stream frame's payload */
interface Frame {
  cursor: number;
}

const RECONNECT_MS = 2000;

/** How much of a peeked agent's activity the window keeps */
const ACTIVITY_KEPT = 500;

/**
 * Keeps a store in sync with one source: an initial load, then the event stream. Events that
 * arrive while the initial load is in flight wait for it, so a snapshot never overwrites them.
 */
export class NewioSync {
  readonly store: NewioStore;
  readonly source: NewioSource;
  #cursor: number | null = null;
  #events: EventSource | null = null;
  #reconnect: ReturnType<typeof setTimeout> | null = null;
  #queue: NewioStreamEvent[] | null = null;
  #stopped = false;
  #pendingSeq = 0;
  /** Events apply one at a time, in stream order, so a slow fetch never lands after a newer one */
  #chain: Promise<void> = Promise.resolve();

  constructor(source: NewioSource) {
    this.source = source;
    this.store = createStore<NewioState>(() => ({
      status: "connecting",
      error: null,
      live: false,
      conversations: {},
      threads: {},
      contacts: [],
      friendRequests: { incoming: [], outgoing: [] },
      activeConversationId: null,
      agents: {},
      revision: { memory: {}, friendRequests: 0, conversations: 0 },
      agentLive: {},
      working: {},
      activity: [],
    }));
  }

  start(): void {
    this.#stopped = false;
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    this.#events?.close();
    this.#events = null;
    if (this.#reconnect) clearTimeout(this.#reconnect);
  }

  #connect(): void {
    if (this.#stopped || typeof EventSource === "undefined") return;
    const initial = this.#cursor === null;
    const events = new EventSource(this.source.streamUrl(this.#cursor));
    this.#events = events;

    events.addEventListener("ready", (frame) => {
      const { cursor } = JSON.parse((frame as MessageEvent).data) as Frame;
      this.store.setState({ live: true });
      if (initial) {
        this.#cursor = cursor;
        void this.#loadAll();
      }
    });
    events.addEventListener("newio", (frame) => {
      const event = JSON.parse((frame as MessageEvent).data) as NewioStreamEvent;
      // Live events (cursor -1) were never stored: they don't move the cursor
      if (event.cursor >= 0) {
        if (this.#cursor !== null && event.cursor <= this.#cursor) return;
        this.#cursor = event.cursor;
      }
      if (this.#queue) this.#queue.push(event);
      else this.#enqueue(event.event);
    });
    events.onerror = () => {
      events.close();
      this.store.setState({ live: false });
      if (this.#stopped) return;
      this.#reconnect = setTimeout(() => this.#connect(), RECONNECT_MS);
    };
  }

  async #loadAll(): Promise<void> {
    this.#queue = [];
    try {
      const [conversations, contacts, friendRequests, agents, working] = await Promise.all([
        this.source.conversations(),
        this.source.contacts(),
        this.source.friendRequests(),
        this.source.agents?.() ?? Promise.resolve([]),
        this.source.working?.() ?? Promise.resolve([]),
      ]);
      // A human's view loads each of their agents; a Peek loads the one it is looking at
      const liveIds = this.source.peekAgentId
        ? [this.source.peekAgentId]
        : agents.map((agent) => agent.id);
      const live = this.source.live
        ? Object.fromEntries(
            await Promise.all(
              liveIds.map(async (id) => [id, await this.source.live?.(id)] as const),
            ),
          )
        : {};
      const activity = (await this.source.activity?.()) ?? [];
      const byConversation: Record<string, string[]> = {};
      for (const pair of working) {
        byConversation[pair.conversation_id] = [
          ...(byConversation[pair.conversation_id] ?? []),
          pair.agent_id,
        ];
      }
      this.store.setState({
        status: "ready",
        error: null,
        conversations: Object.fromEntries(conversations.map((c) => [c.id, c])),
        contacts,
        friendRequests,
        agents: Object.fromEntries(agents.map((agent) => [agent.id, agent])),
        agentLive: live as Record<string, NewioLiveState | null>,
        working: byConversation,
        activity,
      });
    } catch (error) {
      this.store.setState({ status: "error", error: (error as Error).message });
    } finally {
      const queued = this.#queue ?? [];
      this.#queue = null;
      for (const event of queued) this.#enqueue(event.event);
    }
  }

  #enqueue(event: NewioEvent): void {
    this.#chain = this.#chain
      .then(() => this.apply(event))
      .catch((error: unknown) => {
        console.error("[newio] applying an event failed:", error);
      });
  }

  /** Applies one event from the stream */
  async apply(event: NewioEvent): Promise<void> {
    switch (event.type) {
      case "message.created":
      case "message.updated":
        await this.#receive(event.message);
        return;
      case "conversation.updated":
        this.#bump("conversations");
        await this.refreshConversation(event.conversation_id);
        return;
      case "conversation.removed":
        this.#bump("conversations");
        this.store.setState((state) => {
          const { [event.conversation_id]: _gone, ...conversations } = state.conversations;
          return { conversations };
        });
        return;
      case "contacts.changed":
        this.store.setState({ contacts: await this.source.contacts() });
        return;
      case "friend_requests.changed":
        this.#bump("friendRequests");
        this.store.setState({ friendRequests: await this.source.friendRequests() });
        return;
      case "account.updated":
        // Names and avatars live inside conversations' member lists
        this.store.setState({
          conversations: Object.fromEntries(
            (await this.source.conversations()).map((c) => [c.id, c]),
          ),
          contacts: await this.source.contacts(),
        });
        // One of the viewer's agents, possibly one just registered
        await this.refreshAgents();
        return;
      case "runtime.updated":
        await this.refreshAgents();
        return;
      case "memory.updated":
        this.store.setState((state) => ({
          revision: {
            ...state.revision,
            memory: {
              ...state.revision.memory,
              [event.agent_id]: (state.revision.memory[event.agent_id] ?? 0) + 1,
            },
          },
        }));
        return;
      case "runtime.live":
        this.store.setState((state) => ({
          agentLive: { ...state.agentLive, [event.agent_id]: event.live },
        }));
        return;
      case "runtime.activity":
        if (event.agent_id !== this.source.peekAgentId) return;
        this.store.setState((state) => {
          const known = new Set(state.activity.map((item) => item.id));
          const fresh = event.items.filter((item) => !known.has(item.id));
          return { activity: [...state.activity, ...fresh].slice(-ACTIVITY_KEPT) };
        });
        return;
      case "agent.working":
        this.store.setState((state) => {
          const current = state.working[event.conversation_id] ?? [];
          const next = event.working
            ? [...new Set([...current, event.agent_id])]
            : current.filter((id) => id !== event.agent_id);
          return { working: { ...state.working, [event.conversation_id]: next } };
        });
        return;
      case "agent.control":
      case "agent.context":
      case "cron.changed":
        // Meant for the connector
        return;
    }
  }

  #bump(key: "friendRequests" | "conversations"): void {
    this.store.setState((state) => ({
      revision: { ...state.revision, [key]: state.revision[key] + 1 },
    }));
  }

  async refreshAgents(): Promise<void> {
    if (!this.source.agents) return;
    const agents = await this.source.agents();
    this.store.setState({ agents: Object.fromEntries(agents.map((agent) => [agent.id, agent])) });
  }

  async #receive(message: NewioMessage): Promise<void> {
    const state = this.store.getState();
    const conversation = state.conversations[message.conversation_id];
    if (!conversation) {
      await this.refreshConversation(message.conversation_id);
      return;
    }
    const thread = state.threads[message.conversation_id];
    const active = state.activeConversationId === message.conversation_id;
    const fromOther = message.sender_id !== this.source.viewerId;
    const counts = COUNTS_UNREAD.has(message.kind) && !message.visible_to;
    this.store.setState((current) => ({
      threads: thread?.loaded
        ? {
            ...current.threads,
            [message.conversation_id]: {
              ...thread,
              messages: mergeMessages(thread.messages, [message]),
            },
          }
        : current.threads,
      conversations: {
        ...current.conversations,
        [conversation.id]: {
          ...conversation,
          last_message: counts ? message : conversation.last_message,
          last_message_at: counts ? message.created_at : conversation.last_message_at,
          unread: conversation.unread + (counts && fromOther && !active ? 1 : 0),
        },
      },
    }));
    if (active && fromOther) this.markRead(message.conversation_id, message.cursor);
  }

  async refreshConversation(id: string): Promise<void> {
    try {
      const conversation = await this.source.conversation(id);
      this.store.setState((state) => ({
        conversations: { ...state.conversations, [id]: conversation },
      }));
    } catch {
      // Gone, or no longer ours
      this.store.setState((state) => {
        const { [id]: _gone, ...conversations } = state.conversations;
        return { conversations };
      });
    }
  }

  /** Opens a conversation: loads its latest page once, and marks it read */
  async open(id: string | null): Promise<void> {
    this.store.setState({ activeConversationId: id });
    if (!id) return;
    const thread = this.store.getState().threads[id];
    if (!thread?.loaded && !thread?.loading) await this.#loadPage(id, null);
    const last = this.store.getState().threads[id]?.messages.at(-1);
    if (last) this.markRead(id, last.cursor);
  }

  async loadOlder(id: string): Promise<void> {
    const thread = this.store.getState().threads[id];
    if (!thread || thread.loading || thread.nextBefore === null) return;
    await this.#loadPage(id, thread.nextBefore);
  }

  async #loadPage(id: string, before: number | null): Promise<void> {
    this.#setThread(id, (thread) => ({ ...thread, loading: true }));
    try {
      const page = await this.source.messages(id, before);
      this.#setThread(id, (thread) => ({
        messages: mergeMessages(thread.messages, page.messages),
        nextBefore: page.next_before,
        loaded: true,
        loading: false,
      }));
    } catch (error) {
      this.#setThread(id, (thread) => ({ ...thread, loading: false }));
      throw error;
    }
  }

  #setThread(id: string, update: (thread: Thread) => Thread): void {
    this.store.setState((state) => ({
      threads: { ...state.threads, [id]: update(state.threads[id] ?? EMPTY_THREAD) },
    }));
  }

  markRead(id: string, cursor: number): void {
    if (this.source.readOnly || !this.source.markRead) return;
    const conversation = this.store.getState().conversations[id];
    if (conversation && conversation.unread > 0) {
      this.store.setState((state) => ({
        conversations: { ...state.conversations, [id]: { ...conversation, unread: 0 } },
      }));
    }
    if (conversation && cursor <= conversation.me.last_read_cursor) return;
    void this.source.markRead(id, cursor).catch(() => {});
  }

  /**
   * Shows a message the viewer is sending before the server confirms it; the confirmed copy
   * (same id) replaces it, and a failure marks it so the UI can offer a retry.
   */
  addPending(message: Omit<NewioMessage, "cursor">): void {
    this.#pendingSeq += 1;
    const pending: NewioMessage = {
      ...message,
      cursor: Number.MAX_SAFE_INTEGER - 1_000_000 + this.#pendingSeq,
      meta: { ...message.meta, pending: true },
    };
    this.#setThread(message.conversation_id, (thread) => ({
      ...thread,
      messages: mergeMessages(thread.messages, [pending]),
    }));
  }

  confirm(message: NewioMessage): void {
    void this.#receive(message);
  }

  fail(conversationId: string, id: string): void {
    this.#setThread(conversationId, (thread) => ({
      ...thread,
      messages: thread.messages.map((message) =>
        message.id === id
          ? { ...message, meta: { ...message.meta, pending: false, failed: true } }
          : message,
      ),
    }));
  }
}
