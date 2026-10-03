import type {
  NewioAccount,
  NewioActivity,
  NewioContactsResponse,
  NewioConversation,
  NewioConversationsResponse,
  NewioFriendRequestsResponse,
  NewioLiveState,
  NewioMemoryResponse,
  NewioMessagesResponse,
} from "../../../backend/src/newio/contract.ts";
import { ACCOUNT_HEADER, NEWIO_BASE, NewioApiError, type NewioClientOptions } from "./api.ts";
import type { NewioSource } from "./store.ts";

export interface PeekCron {
  id: string;
  label: string;
  schedule: string;
  payload: string | null;
  next_run_at: string | null;
}

export interface PeekSessions {
  live: NewioLiveState | null;
  stored: Array<{
    route_key: string;
    kind: string;
    status: string;
    model: string | null;
    mode: string | null;
    handoff_note: string | null;
    last_activity_at: string;
  }>;
}

/**
 * The Peek API, as the agent's owner: everything here is a GET. There is deliberately no way to
 * write through this client — a Peek window can't act, even by mistake.
 */
export function createPeekClient(
  ownerId: string,
  agentId: string,
  options: NewioClientOptions = {},
) {
  const base = `${options.baseUrl ?? NEWIO_BASE}/peek/${encodeURIComponent(agentId)}`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const enc = encodeURIComponent;
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetchImpl(`${base}${path}`, { headers: { [ACCOUNT_HEADER]: ownerId } });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new NewioApiError(
        res.status,
        String(body.error ?? "error"),
        String(body.message ?? `Request failed (${res.status})`),
      );
    }
    return body as T;
  };

  return {
    agentId,
    profile: () => get<{ agent: NewioAccount }>("/profile"),
    conversations: () => get<NewioConversationsResponse>("/conversations"),
    conversation: (id: string) =>
      get<{ conversation: NewioConversation }>(`/conversations/${enc(id)}`),
    messages: (id: string, before?: number | null, limit = 50) =>
      get<NewioMessagesResponse>(
        `/conversations/${enc(id)}/messages?limit=${limit}${before ? `&before=${before}` : ""}`,
      ),
    contacts: () => get<NewioContactsResponse>("/contacts"),
    friendRequests: () => get<NewioFriendRequestsResponse>("/friend-requests"),
    sessions: () => get<PeekSessions>("/sessions"),
    activity: () => get<{ activity: NewioActivity[] }>("/activity"),
    crons: () => get<{ crons: PeekCron[] }>("/crons"),
    memory: () => get<NewioMemoryResponse>("/memory"),
    streamUrl: (after: number | null) =>
      `${base}/stream?as=${enc(ownerId)}${after !== null ? `&after=${after}` : ""}`,
    attachmentUrl: (key: string, download = false) =>
      `${base}/attachments/${enc(key)}?as=${enc(ownerId)}${download ? "&download" : ""}`,
  };
}

export type PeekClient = ReturnType<typeof createPeekClient>;

/** An agent's point of view, read-only: what a Peek window's store syncs from */
export function peekSource(client: PeekClient): NewioSource {
  return {
    viewerId: client.agentId,
    readOnly: true,
    peekAgentId: client.agentId,
    conversations: async () => (await client.conversations()).conversations,
    conversation: async (id) => (await client.conversation(id)).conversation,
    messages: (id, before) => client.messages(id, before),
    contacts: async () => (await client.contacts()).contacts,
    friendRequests: () => client.friendRequests(),
    streamUrl: client.streamUrl,
    attachmentUrl: client.attachmentUrl,
    live: async () => (await client.sessions()).live,
    activity: async () => (await client.activity()).activity,
    // No markRead: peeking never moves the agent's read state
  };
}
