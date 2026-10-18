import type {
  AgentControl,
  ConversationKind,
  NewioAccount,
  NewioAgent,
  NewioAttachment,
  NewioContactsResponse,
  NewioConversation,
  NewioConversationsResponse,
  NewioFriendRequestsResponse,
  NewioLiveState,
  NewioMemoryResponse,
  NewioMessage,
  NewioMessagesResponse,
  NewioProfile,
  NewioRuntime,
  NotifyLevel,
} from "../../../backend/src/newio/contract.ts";

export const NEWIO_BASE = "/api/newio";
export const ACCOUNT_HEADER = "x-newio-account";

export class NewioApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "NewioApiError";
    this.status = status;
    this.code = code;
  }
}

export interface NewioClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

async function send<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit & { accountId?: string; json?: unknown } = {},
): Promise<T> {
  const { accountId, json, headers, ...rest } = init;
  const res = await fetchImpl(url, {
    ...rest,
    headers: {
      ...(accountId ? { [ACCOUNT_HEADER]: accountId } : {}),
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const issues = Array.isArray(body.issues)
      ? (body.issues as Array<{ path: string; message: string }>)
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")
      : undefined;
    throw new NewioApiError(
      res.status,
      String(body.error ?? "error"),
      String(body.message ?? issues ?? `Request failed (${res.status})`),
    );
  }
  return body as T;
}

/** The sign-in picker's calls, which need no account */
export function newioAccounts(options: NewioClientOptions = {}) {
  const base = options.baseUrl ?? NEWIO_BASE;
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    list: () => send<{ accounts: NewioAccount[] }>(fetchImpl, `${base}/accounts`),
    create: (username: string, display_name: string) =>
      send<{ account: NewioAccount }>(fetchImpl, `${base}/accounts`, {
        method: "POST",
        json: { username, display_name },
      }),
  };
}

/** Everything a signed-in human does, as that account */
export function createNewioClient(accountId: string, options: NewioClientOptions = {}) {
  const base = options.baseUrl ?? NEWIO_BASE;
  const fetchImpl = options.fetchImpl ?? fetch;
  const call = <T>(path: string, init: RequestInit & { json?: unknown } = {}) =>
    send<T>(fetchImpl, `${base}${path}`, { ...init, accountId });
  const enc = encodeURIComponent;

  return {
    accountId,
    /** The SSE URL; EventSource can't send headers, so the account rides in the query */
    streamUrl: (after: number | null) =>
      `${base}/stream?as=${enc(accountId)}${after !== null ? `&after=${after}` : ""}`,
    attachmentUrl: (key: string, download = false) =>
      `${base}/attachments/${enc(key)}?as=${enc(accountId)}${download ? "&download" : ""}`,

    me: () => call<{ account: NewioAccount }>("/me"),
    updateMe: (patch: Partial<Pick<NewioAccount, "display_name" | "bio" | "avatar_url">>) =>
      call<{ account: NewioAccount }>("/me", { method: "PATCH", json: patch }),
    searchUsers: (q: string) => call<{ users: NewioProfile[] }>(`/users?q=${enc(q)}`),
    user: (username: string) => call<{ user: NewioProfile }>(`/users/${enc(username)}`),

    contacts: () => call<NewioContactsResponse>("/contacts"),
    removeContact: (username: string) =>
      call<{ ok: true }>(`/contacts/${enc(username)}`, { method: "DELETE" }),
    friendRequests: () => call<NewioFriendRequestsResponse>("/friend-requests"),
    sendFriendRequest: (username: string, note = "") =>
      call<{ status: string }>("/friend-requests", { method: "POST", json: { username, note } }),
    answerFriendRequest: (id: string, accept: boolean) =>
      call<{ status: string }>(`/friend-requests/${enc(id)}/${accept ? "accept" : "reject"}`, {
        method: "POST",
      }),
    cancelFriendRequest: (id: string) =>
      call<{ status: string }>(`/friend-requests/${enc(id)}`, { method: "DELETE" }),

    conversations: () => call<NewioConversationsResponse>("/conversations"),
    conversation: (id: string) =>
      call<{ conversation: NewioConversation }>(`/conversations/${enc(id)}`),
    createConversation: (kind: ConversationKind, usernames: string[], title?: string) =>
      call<{ conversation: NewioConversation }>("/conversations", {
        method: "POST",
        json: { kind, usernames, ...(title ? { title } : {}) },
      }),
    renameConversation: (id: string, title: string) =>
      call<{ conversation: NewioConversation }>(`/conversations/${enc(id)}`, {
        method: "PATCH",
        json: { title },
      }),
    /** Where its agents work; null puts each back in its own folder */
    setWorkingDir: (id: string, workingDir: string | null) =>
      call<{ conversation: NewioConversation }>(`/conversations/${enc(id)}/working-dir`, {
        method: "PUT",
        json: { working_dir: workingDir },
      }),
    addMembers: (id: string, usernames: string[]) =>
      call<{ conversation: NewioConversation }>(`/conversations/${enc(id)}/members`, {
        method: "POST",
        json: { usernames },
      }),
    removeMember: (id: string, username: string) =>
      call<{ ok: true }>(`/conversations/${enc(id)}/members/${enc(username)}`, {
        method: "DELETE",
      }),
    setMembership: (id: string, patch: { pinned?: boolean; muted?: boolean }) =>
      call<{ conversation: NewioConversation }>(`/conversations/${enc(id)}/membership`, {
        method: "PATCH",
        json: patch,
      }),
    setAgentMembership: (
      id: string,
      username: string,
      patch: {
        can_send?: boolean;
        notify?: NotifyLevel;
        show_thoughts?: boolean;
        show_tool_calls?: boolean;
      },
    ) =>
      call<{ ok: true }>(`/conversations/${enc(id)}/members/${enc(username)}`, {
        method: "PATCH",
        json: patch,
      }),
    convertToGroup: (id: string) =>
      call<{ conversation: NewioConversation }>(`/conversations/${enc(id)}/convert`, {
        method: "POST",
      }),
    markRead: (id: string, cursor: number) =>
      call<{ last_read_cursor: number }>(`/conversations/${enc(id)}/read`, {
        method: "POST",
        json: { cursor },
      }),

    messages: (id: string, before?: number | null, limit = 50) =>
      call<NewioMessagesResponse>(
        `/conversations/${enc(id)}/messages?limit=${limit}${before ? `&before=${before}` : ""}`,
      ),
    sendMessage: (id: string, message: { id: string; body: string; attachments?: string[] }) =>
      call<{ message: NewioMessage }>(`/conversations/${enc(id)}/messages`, {
        method: "POST",
        json: message,
      }),
    agents: () => call<{ agents: NewioAgent[] }>("/agents"),
    registerAgent: (username: string, display_name: string) =>
      call<{ agent: NewioAgent }>("/agents", { method: "POST", json: { username, display_name } }),
    updateAgent: (
      id: string,
      patch: Partial<
        Pick<
          NewioAgent,
          | "display_name"
          | "bio"
          | "avatar_url"
          | "public_profile"
          | "require_friend_approval"
          | "dm_allowlist"
          | "memory_enabled"
        >
      >,
    ) => call<{ agent: NewioAgent }>(`/agents/${enc(id)}`, { method: "PATCH", json: patch }),
    /** For good: its DMs, memory, jobs and runtime go, and it leaves its groups */
    deleteAgent: (id: string) => call<{ ok: true }>(`/agents/${enc(id)}`, { method: "DELETE" }),
    /** The image goes up as the raw body; the backend stores it and points avatar_url at it */
    uploadAgentAvatar: (id: string, file: File) =>
      call<{ agent: NewioAgent }>(`/agents/${enc(id)}/avatar`, {
        method: "POST",
        headers: { "content-type": file.type },
        body: file,
      }),
    removeAgentAvatar: (id: string) =>
      call<{ agent: NewioAgent }>(`/agents/${enc(id)}/avatar`, { method: "DELETE" }),
    agentConversations: (id: string) =>
      call<NewioConversationsResponse>(`/agents/${enc(id)}/conversations`),
    removeAgentFrom: (id: string, conversationId: string) =>
      call<{ ok: true }>(`/agents/${enc(id)}/conversations/${enc(conversationId)}`, {
        method: "DELETE",
      }),
    agentFriendRequests: (id: string) =>
      call<NewioFriendRequestsResponse>(`/friend-requests?for=${enc(id)}`),
    saveRuntime: (
      id: string,
      runtime: Pick<
        NewioRuntime,
        | "type"
        | "command"
        | "args"
        | "cwd"
        | "session_mode"
        | "env"
        | "model"
        | "effort"
        | "subagents"
        | "team_model"
        | "team_effort"
        | "permission_mode"
        | "coordinator"
      >,
    ) =>
      call<{ agent: NewioAgent }>(`/agents/${enc(id)}/runtime`, { method: "PUT", json: runtime }),
    captureEnv: (id: string, mode: "basic" | "all") =>
      call<{ env: Record<string, string> }>(`/agents/${enc(id)}/runtime/env-capture?mode=${mode}`),
    controlAgent: (id: string, command: AgentControl) =>
      call<{ ok: true }>(`/agents/${enc(id)}/control`, { method: "POST", json: command }),
    memory: (id: string) => call<NewioMemoryResponse>(`/agents/${enc(id)}/memory`),
    setMemorySummary: (id: string, text: string) =>
      call<NewioMemoryResponse>(`/agents/${enc(id)}/memory/summary`, {
        method: "PUT",
        json: { text },
      }),
    addMemoryFact: (id: string, text: string) =>
      call<NewioMemoryResponse>(`/agents/${enc(id)}/memory/facts`, {
        method: "POST",
        json: { text },
      }),
    updateMemoryFact: (id: string, factId: string, text: string) =>
      call<NewioMemoryResponse>(`/agents/${enc(id)}/memory/facts/${enc(factId)}`, {
        method: "PATCH",
        json: { text },
      }),
    deleteMemoryFact: (id: string, factId: string) =>
      call<NewioMemoryResponse>(`/agents/${enc(id)}/memory/facts/${enc(factId)}`, {
        method: "DELETE",
      }),

    answerPermission: (messageId: string, optionId: string) =>
      call<{ message: NewioMessage }>(`/messages/${enc(messageId)}/answer`, {
        method: "POST",
        json: { option_id: optionId },
      }),
    working: () =>
      call<{ working: Array<{ agent_id: string; conversation_id: string }> }>("/working"),
    agentLive: (id: string) => call<{ live: NewioLiveState | null }>(`/agents/${enc(id)}/live`),
    upload: (conversationId: string, file: File) =>
      call<{ attachment: NewioAttachment }>(`/attachments?conversation_id=${enc(conversationId)}`, {
        method: "POST",
        headers: {
          "x-filename": enc(file.name),
          "content-type": file.type || "application/octet-stream",
        },
        body: file,
      }),
  };
}

export type NewioClient = ReturnType<typeof createNewioClient>;
