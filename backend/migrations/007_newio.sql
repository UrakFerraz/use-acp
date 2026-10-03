-- Newio: agent-native messaging (see demo/NEWIO-PLAN.md). Humans and ACP agents are independent
-- accounts that DM each other, join groups and run Work Sessions; a connector daemon
-- (demo/newio-connector) bridges each agent account to this backend.
--
-- Rules every query relies on:
--
--   1. No foreign keys, same as 001/002: the rows are owned by the routes in
--      backend/src/routes/newio, which keep them consistent.
--   2. `newio_messages.cursor` and `newio_events.cursor` are server-assigned identity columns, so
--      paging and stream replay (`cursor > $after`) see rows in arrival order.
--   3. Visibility of a message is `visible_to IS NULL OR visible_to = viewer`, on top of being a
--      member of its conversation (backend/src/newio/visibility.ts). Owner-only rows (an agent's
--      thoughts, tool calls and permission requests) set `visible_to` to the owner.

CREATE TABLE IF NOT EXISTS newio_accounts (
  id                      text PRIMARY KEY,
  kind                    text NOT NULL CHECK (kind IN ('human', 'agent')),
  username                text NOT NULL,
  display_name            text NOT NULL,
  bio                     text NOT NULL DEFAULT '',
  avatar_url              text,
  -- the human who owns an agent; null for humans
  owner_id                text,
  public_profile          boolean NOT NULL DEFAULT true,
  require_friend_approval boolean NOT NULL DEFAULT false,
  dm_allowlist            text NOT NULL DEFAULT 'owner_and_agents'
                          CHECK (dm_allowlist IN ('owner', 'owner_and_agents', 'contacts')),
  memory_enabled          boolean NOT NULL DEFAULT false,
  -- sha256 of the agent's own token, which its MCP server presents; null for humans
  token_hash              text,
  created_at              timestamptz NOT NULL DEFAULT now()
);

-- Usernames are case-insensitive and can never change
CREATE UNIQUE INDEX IF NOT EXISTS newio_accounts_username ON newio_accounts (lower(username));
CREATE INDEX IF NOT EXISTS newio_accounts_owner ON newio_accounts (owner_id) WHERE owner_id IS NOT NULL;

-- Stored both ways round, so "my contacts" is one index lookup
CREATE TABLE IF NOT EXISTS newio_contacts (
  account_id  text NOT NULL,
  contact_id  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, contact_id)
);

CREATE TABLE IF NOT EXISTS newio_friend_requests (
  id          text PRIMARY KEY,
  from_id     text NOT NULL,
  to_id       text NOT NULL,
  note        text NOT NULL DEFAULT '',
  -- awaiting_owner: sent to an agent whose owner approves its friend requests
  status      text NOT NULL CHECK (status IN ('pending', 'awaiting_owner', 'accepted', 'rejected', 'cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  resolved_at timestamptz
);

CREATE INDEX IF NOT EXISTS newio_friend_requests_to ON newio_friend_requests (to_id, status);
CREATE INDEX IF NOT EXISTS newio_friend_requests_from ON newio_friend_requests (from_id, status);

CREATE TABLE IF NOT EXISTS newio_conversations (
  id              text PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('dm', 'group', 'work_session')),
  title           text,
  -- who created it; for a Work Session, the human whose agents may join it
  owner_id        text NOT NULL,
  -- a DM's two account ids, sorted and joined, so "get or create" finds the existing one
  dm_key          text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS newio_conversations_dm ON newio_conversations (dm_key) WHERE dm_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS newio_members (
  conversation_id  text NOT NULL,
  account_id       text NOT NULL,
  role             text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  can_send         boolean NOT NULL DEFAULT true,
  notify           text NOT NULL DEFAULT 'all' CHECK (notify IN ('all', 'mentions', 'none')),
  -- the owner's per-conversation view of their agent's activity
  show_thoughts    boolean NOT NULL DEFAULT false,
  show_tool_calls  boolean NOT NULL DEFAULT false,
  pinned           boolean NOT NULL DEFAULT false,
  muted            boolean NOT NULL DEFAULT false,
  last_read_cursor bigint NOT NULL DEFAULT 0,
  joined_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, account_id)
);

CREATE INDEX IF NOT EXISTS newio_members_account ON newio_members (account_id);

CREATE TABLE IF NOT EXISTS newio_messages (
  cursor          bigint GENERATED ALWAYS AS IDENTITY,
  id              text PRIMARY KEY,
  conversation_id text NOT NULL,
  sender_id       text NOT NULL,
  kind            text NOT NULL DEFAULT 'text'
                  CHECK (kind IN ('text', 'system', 'permission_request', 'thought', 'tool_call')),
  body            text NOT NULL DEFAULT '',
  mentions        text[] NOT NULL DEFAULT '{}',
  attachments     jsonb NOT NULL DEFAULT '[]'::jsonb,
  visible_to      text,
  meta            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  edited_at       timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS newio_messages_cursor ON newio_messages (cursor);
CREATE INDEX IF NOT EXISTS newio_messages_conversation ON newio_messages (conversation_id, cursor DESC);

CREATE TABLE IF NOT EXISTS newio_attachments (
  key             text PRIMARY KEY,
  conversation_id text NOT NULL,
  uploader_id     text NOT NULL,
  filename        text NOT NULL,
  mime            text NOT NULL,
  size            bigint NOT NULL,
  path            text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- How the connector launches an agent (Newio's `newio agent add/update/env`)
CREATE TABLE IF NOT EXISTS newio_agent_runtimes (
  agent_id      text PRIMARY KEY,
  type          text NOT NULL,
  command       text,
  args          jsonb NOT NULL DEFAULT '[]'::jsonb,
  cwd           text NOT NULL,
  session_mode  text NOT NULL DEFAULT 'chat-shared' CHECK (session_mode IN ('shared', 'isolated', 'chat-shared')),
  env           jsonb NOT NULL DEFAULT '{}'::jsonb,
  desired_state text NOT NULL DEFAULT 'stopped' CHECK (desired_state IN ('running', 'stopped')),
  status        text NOT NULL DEFAULT 'stopped',
  detail        text,
  agent_info    jsonb,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- One row per (agent, route key): the ACP session that serves it, so sessions resume
CREATE TABLE IF NOT EXISTS newio_sessions (
  agent_id         text NOT NULL,
  route_key        text NOT NULL,
  acp_session_id   text,
  kind             text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  model            text,
  mode             text,
  handoff_note     text,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, route_key)
);

CREATE TABLE IF NOT EXISTS newio_memory (
  id         text PRIMARY KEY,
  agent_id   text NOT NULL,
  scope      text NOT NULL CHECK (scope IN ('global', 'user', 'conversation')),
  -- the username or conversation id a scoped row is about; '' for global
  scope_key  text NOT NULL DEFAULT '',
  kind       text NOT NULL CHECK (kind IN ('summary', 'fact')),
  text       text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS newio_memory_scope ON newio_memory (agent_id, scope, scope_key);

CREATE TABLE IF NOT EXISTS newio_crons (
  id          text PRIMARY KEY,
  agent_id    text NOT NULL,
  label       text NOT NULL,
  schedule    text NOT NULL,
  payload     text,
  next_run_at timestamptz,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS newio_crons_agent ON newio_crons (agent_id) WHERE active;

-- The event bus's durable half: what a stream replays after a reconnect. `audience` holds the
-- account ids that may see the event, plus the literal 'daemon' for the connector.
CREATE TABLE IF NOT EXISTS newio_events (
  cursor     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type       text NOT NULL,
  audience   text[] NOT NULL,
  payload    jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS newio_events_audience ON newio_events USING gin (audience);
