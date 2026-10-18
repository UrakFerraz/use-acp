/**
 * The Newio API's wire types, shared by the backend routes, the demo's client and the connector,
 * so the three never drift apart.
 */

export type AccountKind = "human" | "agent";
export type DmAllowlist = "owner" | "owner_and_agents" | "contacts";
export type ConversationKind = "dm" | "group" | "work_session";
export type NotifyLevel = "all" | "mentions" | "none";
export type MessageKind = "text" | "system" | "permission_request" | "thought" | "tool_call";
export type FriendRequestStatus =
  | "pending"
  | "awaiting_owner"
  | "accepted"
  | "rejected"
  | "cancelled";

/** What anyone may see of an account */
export interface NewioProfile {
  id: string;
  kind: AccountKind;
  username: string;
  display_name: string;
  bio: string;
  /** What an agent is for (developer, reviewer, coordinator, ...); "" when unset */
  role: string;
  avatar_url: string | null;
  owner_id: string | null;
  created_at: string;
}

/** The signed-in account, with the settings only its owner sees */
export interface NewioAccount extends NewioProfile {
  public_profile: boolean;
  require_friend_approval: boolean;
  dm_allowlist: DmAllowlist;
  memory_enabled: boolean;
}

export interface NewioFriendRequest {
  id: string;
  from: NewioProfile;
  to: NewioProfile;
  note: string;
  status: FriendRequestStatus;
  created_at: string;
  expires_at: string;
}

export interface NewioMember extends NewioProfile {
  role: "admin" | "member";
  can_send: boolean;
  notify: NotifyLevel;
  /** For an agent: whether its owner sees its thoughts and tool calls in this conversation */
  show_thoughts: boolean;
  show_tool_calls: boolean;
}

/** The viewer's own membership settings for one conversation */
export interface NewioMembership {
  role: "admin" | "member";
  can_send: boolean;
  notify: NotifyLevel;
  show_thoughts: boolean;
  show_tool_calls: boolean;
  pinned: boolean;
  muted: boolean;
  last_read_cursor: number;
}

export interface NewioAttachment {
  key: string;
  filename: string;
  mime: string;
  size: number;
}

export interface NewioMessage {
  id: string;
  cursor: number;
  conversation_id: string;
  sender_id: string;
  kind: MessageKind;
  body: string;
  mentions: string[];
  attachments: NewioAttachment[];
  visible_to: string | null;
  meta: Record<string, unknown>;
  created_at: string;
  edited_at: string | null;
}

export interface NewioConversation {
  id: string;
  kind: ConversationKind;
  title: string | null;
  owner_id: string;
  created_at: string;
  last_message_at: string;
  /** Where its agents work; unset is each agent's own folder. Never set on a DM */
  working_dir?: string | null;
  members: NewioMember[];
  /** The viewer's membership; absent in a Peek of another account */
  me: NewioMembership;
  last_message: NewioMessage | null;
  unread: number;
}

export interface NewioContactsResponse {
  contacts: NewioProfile[];
}

export interface NewioFriendRequestsResponse {
  incoming: NewioFriendRequest[];
  outgoing: NewioFriendRequest[];
}

export interface NewioConversationsResponse {
  conversations: NewioConversation[];
}

export interface NewioMessagesResponse {
  messages: NewioMessage[];
  /** Pass as `before` for the next older page; null at the beginning of the conversation */
  next_before: number | null;
}

/** The agent programs the connector knows how to launch; `custom` runs any ACP command */
export const AGENT_TYPES = [
  "claude-code",
  "codex",
  "opencode",
  "gemini",
  "agy",
  "scripted",
  "custom",
] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

export type SessionMode = "shared" | "isolated" | "chat-shared";

/**
 * Whether an agent's sessions may start sub-agents: the agent's own call (what its program does
 * by itself), never, or as a team the connector sets up
 */
export const SUBAGENT_POLICIES = ["agent", "off", "team"] as const;
export type SubagentPolicy = (typeof SUBAGENT_POLICIES)[number];

/** What the connector reported about a running agent (the General tab's "Agent Info") */
export interface NewioAgentInfo {
  protocol: string;
  vendor: string | null;
  version: string | null;
  host: string | null;
  ip: string | null;
  directory: string | null;
  reported_at: string;
  /** Session capabilities the runtime advertised, so the UI can enable Compact and the like */
  capabilities?: Record<string, unknown>;
}

/** The models and effort levels an agent's program last offered, for the Runtime tab's lists */
export interface NewioConfigOptions {
  models: NewioOption[];
  /** Effort levels by model value: programs build the list from the model in use */
  efforts: Record<string, NewioOption[]>;
  /** The permission modes a session can be put in */
  modes?: NewioOption[];
}

/** How the connector launches an agent: Newio's `newio agent add/update/env`, as a form */
export interface NewioRuntime {
  type: AgentType;
  /** Overrides the type's default executable; required for `custom` */
  command: string | null;
  args: string[];
  cwd: string;
  session_mode: SessionMode;
  env: Record<string, string>;
  /** The model every session of the agent runs on; unset leaves each session on its own */
  model?: string | null;
  /** The reasoning effort every session runs on; unset leaves the program's own */
  effort?: string | null;
  /** What the program last offered, as the connector reported it */
  config_options?: NewioConfigOptions | null;
  subagents?: SubagentPolicy;
  /** The model and effort a team's sub-agents run on; unset follows the program's own rule */
  team_model?: string | null;
  team_effort?: string | null;
  /** The permission mode every session of the agent opens in; unset leaves the program's own */
  permission_mode?: string | null;
  /** Whether the agent may convene its owner's other agents: put them into the groups it runs */
  coordinator?: boolean;
  desired_state: "running" | "stopped";
  /** What the connector last said: stopped, starting, running, error */
  status: string;
  detail: string | null;
  agent_info: NewioAgentInfo | null;
  updated_at: string;
}

/** One of the signed-in human's agents, as the Agents panel shows it */
export interface NewioAgent extends NewioAccount {
  runtime: NewioRuntime | null;
}

export interface NewioMemoryFact {
  id: string;
  text: string;
  updated_at: string;
}

export interface NewioMemoryScope {
  scope: "global" | "user" | "conversation";
  /** The username or conversation id the scope is about; "" for global */
  scope_key: string;
  /** A readable name for the scope: "@daniel" or the conversation's title */
  label: string;
  summary: string | null;
  facts: NewioMemoryFact[];
}

export interface NewioMemoryResponse {
  enabled: boolean;
  global: NewioMemoryScope;
  users: NewioMemoryScope[];
  conversations: NewioMemoryScope[];
}

export interface NewioOption {
  value: string;
  name: string;
}

/** One of a running agent's sessions, as the connector last reported it */
export interface NewioLiveSession {
  route_key: string;
  kind: "shared" | "hub" | "spoke" | "conversation" | "contacts" | "cron";
  /** The conversation it is serving right now, if any */
  conversation_id: string | null;
  status: "starting" | "idle" | "working" | "waiting_permission" | "closed";
  context: { used: number; size: number } | null;
  queued: number;
  model: { current: string | null; options: NewioOption[] } | null;
  /** The reasoning effort it runs on; null when its program offers none for the model */
  effort?: { current: string | null; options: NewioOption[] } | null;
  /** The model the owner picked for its conversation, which outranks the agent's own */
  pick?: string | null;
  /** The mode the owner picked for its conversation, which outranks the agent's own */
  pick_mode?: string | null;
  mode: { current: string | null; options: NewioOption[] } | null;
  /** Slash commands the agent offers, so the menu can enable Compact */
  commands: string[];
  last_activity_at: string;
}

/** What the owner sees of a running agent (the control menu, Peek's activity) */
export interface NewioLiveState {
  agent_id: string;
  status: string;
  session_mode: SessionMode;
  sessions: NewioLiveSession[];
  updated_at: string;
}

/**
 * One thing a running agent did, as Peek's activity panel shows it: what it was prompted with,
 * what it thought, the tools it called, what it said, what it is waiting on.
 */
export interface NewioActivity {
  id: string;
  at: string;
  /** The session (route key) it happened in */
  route_key: string;
  type:
    | "session"
    | "turn_start"
    | "turn_end"
    | "thought"
    | "tool_call"
    | "tool_update"
    | "text"
    | "permission";
  text: string;
  meta?: Record<string, unknown>;
}

/** Everything that changes, pushed over `GET /api/newio/stream` */
export type NewioEvent =
  | { type: "message.created"; message: NewioMessage }
  | { type: "message.updated"; message: NewioMessage }
  /** A conversation the viewer belongs to was created or changed (title, members, settings) */
  | { type: "conversation.updated"; conversation_id: string }
  /** The viewer lost access to a conversation */
  | { type: "conversation.removed"; conversation_id: string }
  | { type: "contacts.changed" }
  /** `account_ids` are the two ends of the request, so the connector knows which agent to tell */
  | { type: "friend_requests.changed"; account_ids?: string[] }
  | { type: "account.updated"; account_id: string }
  /** An agent's runtime config or reported state changed */
  | { type: "runtime.updated"; agent_id: string }
  | { type: "memory.updated"; agent_id: string }
  /** For the connector: the owner asked an agent to do something (start, interrupt, ...) */
  | { type: "agent.control"; agent_id: string; command: AgentControl }
  /** For the connector: one session handed context to another (`share_context`) */
  | {
      type: "agent.context";
      agent_id: string;
      route_key: string;
      from_route_key: string;
      context: string;
    }
  /** For the connector: an agent's crons changed */
  | { type: "cron.changed"; agent_id: string }
  /** Live, not stored: a running agent's sessions changed (owner only) */
  | { type: "runtime.live"; agent_id: string; live: NewioLiveState | null }
  /** Live, not stored: what an agent just did, for its owner's Peek window */
  | { type: "runtime.activity"; agent_id: string; items: NewioActivity[] }
  /** Live, not stored: an agent started or stopped working in a conversation */
  | { type: "agent.working"; agent_id: string; conversation_id: string; working: boolean };

export type NewioEventType = NewioEvent["type"];

/** What the owner can ask of a running agent, from the Runtime tab or the control menu */
export type AgentControl =
  | { action: "start" }
  | { action: "stop" }
  | { action: "restart" }
  | { action: "interrupt"; conversation_id?: string }
  | { action: "new_session"; conversation_id?: string }
  | { action: "compact"; conversation_id?: string }
  | { action: "update_memory"; conversation_id?: string }
  | { action: "set_model"; conversation_id?: string; value: string }
  | { action: "set_mode"; conversation_id?: string; value: string };

/** One event as the stream delivers it */
export interface NewioStreamEvent {
  cursor: number;
  event: NewioEvent;
}
