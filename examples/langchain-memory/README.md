# LangChain memory, sessions, prompts and file handling

Seven runnable examples covering the parts of a LangChain app that have to survive a restart:
short-term memory, long-term memory, session identity, chat history, prompt storage and
document loading.

Everything here runs **offline with no API key**. `src/lib/model.ts` returns a deterministic
`EchoChatModel` unless `OPENAI_API_KEY` is set, and the echo model's reply names how much
conversation it was handed — so you can see memory working without trusting a model to
behave. Set `OPENAI_API_KEY` and the same code runs against a real model unchanged.

## Running

Node 22.18+ (these are `.ts` files run directly; Node strips the types). From the repo root:

```bash
node examples/langchain-memory/src/01-short-term-sqlite.ts   # run it twice
node examples/langchain-memory/src/02-short-term-redis.ts    # needs a Redis server
node examples/langchain-memory/src/03-long-term-store.ts
node examples/langchain-memory/src/04-sessions.ts
node examples/langchain-memory/src/05-chat-history.ts
node examples/langchain-memory/src/06-prompts.ts
node examples/langchain-memory/src/07-file-handling.ts
```

Tests and types:

```bash
pnpm vitest run examples/langchain-memory      # 54 tests
npx tsc -p examples/langchain-memory           # type check (the root tsconfig only covers src/)
```

Optional environment:

| Variable | Effect |
| --- | --- |
| `OPENAI_API_KEY` | Use a real model instead of the offline echo model |
| `OPENAI_BASE_URL` | Point at any OpenAI-compatible gateway (Ollama, vLLM, a proxy) |
| `LANGCHAIN_EXAMPLE_MODEL` | Model id, default `gpt-4.1-mini` |
| `REDIS_URL` | Required for example 02 and for the Redis tests to run at all |
| `LANGSMITH_API_KEY` | Enables the live LangChain Hub pull in example 06 |

Generated databases and files go to `.data/`, which is gitignored. Example 01 takes
`--reset`; 04 and 05 reset themselves so their output is deterministic.

## The two kinds of memory

This is the distinction the whole directory is organised around, and the one that is easiest
to get wrong:

|  | Short-term | Long-term |
| --- | --- | --- |
| LangGraph concept | **checkpointer** (`BaseCheckpointSaver`) | **store** (`BaseStore`) |
| Scope | one thread / one conversation | a namespace, across every thread |
| Holds | the full graph state, including messages | facts, preferences, summaries, documents |
| Addressed by | `configurable.thread_id` | `["memories", userId]` + key |
| Reached from a tool | it *is* the state | `getStore()` |
| Lifetime | as long as the conversation matters | as long as the user does |

A checkpointer makes the agent remember *what we just said*. A store makes it remember *who
you are*. Most "the agent forgot" bugs are one of these being asked to do the other's job.

## What each example shows

### 01 — Short-term memory with session persistence (SQLite)

`PersistentSaver` (`src/lib/persistent-saver.ts`) is a LangGraph checkpointer that survives a
restart. Run the script twice and the second process picks up the first one's conversation.

It extends `MemorySaver` rather than reimplementing `BaseCheckpointSaver` from scratch, and
adds exactly two behaviours: hydrate a thread from storage before reading it, flush it after
every write. Everything subtle — pending writes, delta channels, parent chains, the
`pendingSends` migration — stays LangGraph's code, which is the point: a checkpointer is a
bad place to discover you got an edge case wrong.

Storage sits behind `CheckpointBackend`, a four-method interface, which is why example 02 is
the same code with a different constructor argument.

**The trade-off, plainly:** a hydrated thread stays in memory for the life of the process,
and every write re-serializes that whole thread. Fine for a chat session, wrong for a
high-traffic server. In production use `@langchain/langgraph-checkpoint-sqlite` or
`@langchain/langgraph-checkpoint-redis`, which write one row per checkpoint. They are not
used here because they pull in a native `better-sqlite3` build, and this repo's pnpm policy
(`onlyBuiltDependencies: []`) does not run install scripts. `node:sqlite` is built into Node
and needs neither.

### 02 — The same thing on Redis

`RedisCheckpointBackend` stores all threads in one hash: field = thread id, so listing is
`HKEYS` and dropping one is `HDEL`. The agent code is byte-for-byte example 01's.

Reach for Redis when several processes serve the same conversation, or when you want
abandoned sessions to expire on their own — `ttlSeconds` does that, and expiry is the main
reason Redis specifically suits *short-term* memory.

```bash
docker run --rm -p 6379:6379 redis:7-alpine
REDIS_URL=redis://127.0.0.1:6379 node examples/langchain-memory/src/02-short-term-redis.ts
```

With no server reachable the example explains what to start and exits 0.

### 03 — Long-term memory with a LangGraph store

`SqliteStore` (`src/lib/sqlite-store.ts`) implements `BaseStore` from scratch. `BaseStore` has
exactly one abstract method, `batch`, so the whole store is four operation handlers: get, put,
search, listNamespaces. Namespaces encode to a delimited path with a trailing separator, so a
prefix search on `["users"]` cannot leak into `["users-archive"]`.

The example wires it into `createAgent({ store })` and shows two tools reaching it through
`getStore()`, then reads the same data back from a *different thread* — which is the whole
point of a store.

Namespaces are also the access-control story: scope by user id and a tool physically cannot
read another user's memories, because it never constructs their namespace.

**Not implemented:** semantic (`query`) search, which needs an embeddings index. `search`
throws a clear error instead of quietly returning unranked rows. For semantic recall use
`new InMemoryStore({ index: { dims, embeddings } })` or a pgvector-backed store.

### 04 — Session management with unique ids

LangGraph knows only `configurable.thread_id`. It accepts any string, has no notion of who
owns it, and cannot list a user's conversations. `SessionRegistry` (`src/lib/sessions.ts`) is
the missing half: it mints a `randomUUID`, records owner / title / last-activity, lists a
user's sessions most-recent-first, and hands back the `RunnableConfig` the agent wants.

Ids are UUIDs rather than counters because they end up in URLs and logs, and a guessable id in
a multi-user app is an invitation to read someone else's thread.

The registry and the checkpoints share one SQLite file, so a session row can never point at
checkpoints that were rolled back. The example also shows the part people forget: deleting a
session has two halves, and skipping `checkpointer.deleteThread()` leaves the transcript
behind.

### 05 — Chat history storage and retrieval

`SqliteChatMessageHistory` (`src/lib/sqlite-chat-history.ts`) extends
`BaseListChatMessageHistory` and stores LangChain's own `StoredMessage` JSON via
`mapChatMessagesToStoredMessages` / `mapStoredMessagesToChatMessages`. That pair is what keeps
an `AIMessage` with tool calls coming back as an `AIMessage` with tool calls; hand-rolled
`{ role, content }` rows are the usual way to lose that, and the loss only shows up later when
a resumed conversation confuses the model.

A checkpointer already persists messages — as opaque graph state. Store the transcript
separately when you need to *query* it: render a history sidebar, export a conversation,
delete one message for a data-deletion request.

The example also writes out the turn loop a checkpointer normally hides (read history, call
model, append both sides), which makes the cost of memory visible: every turn resends the
window. It then bounds that window two ways — a crude `getRecentMessages(n)` and
`trimMessages`, which bounds by tokens and keeps the conversation well-formed rather than
handing the model an orphaned tool result.

### 06 — Prompt persistence: JSON, YAML, LangChain Hub

A prompt is configuration, not code, and it changes on a different schedule than the program
around it. Three places to keep one:

- **A hand-written spec file** (`prompts/assistant.json`, `prompts/assistant.yaml`) — the
  `PromptSpec` shape: name, version, and a list of `{ role, content }`. Reviewable, diffable,
  pinned by git. YAML earns its place here through block scalars: a multi-line system prompt
  reads as text instead of as one escaped string.
- **LangChain's own serialization** — `prompt.toJSON()` and `load()`. Lossless, so a
  `MessagesPlaceholder` (the slot where example 05's history goes) survives the round trip,
  which a hand-written spec cannot express. Verbose and machine-shaped; use it for prompts
  that code builds.
- **LangChain Hub** — `pull("owner/repo")`. Versioned centrally, editable without a redeploy.
  Costs a network call on a hot path, and the prompt is no longer pinned by your git history,
  so pin a commit hash in production.

`resolvePrompt()` shows the production shape: hub first, local file as the floor, and it logs
which one it got. A hub outage should not take the agent down, and silently serving a stale
local prompt while believing you pulled the latest is the failure mode worth avoiding.

**Security note:** `load()` instantiates classes named in the payload — it is effectively
executing configuration. Only ever call it on files you produced. `secretsFromEnv` stays off.

### 07 — File handling for JSON and Markdown

Loading a file is the easy half. What decides whether retrieval works is *granularity* and
*metadata*.

`JSONLoader` produces **one document per string value**, not one per file. With no pointers it
walks the whole object and yields every string it finds, with nothing recording which key each
came from — which is why you usually want pointers (`["/memory_notes"]`). When a record is only
meaningful as a whole, `loadJsonAsSingleDocument` keeps it intact with the fields as metadata.

`MarkdownSectionLoader` splits on headings, one document per section, carrying
`heading`, `level` and a `breadcrumb` of ancestor headings. The breadcrumb is what makes a
retrieved chunk legible later: a hit on "Memory Patterns" is far more useful when it also says
it sits under "Project Knowledge Base". It ignores `#` inside fenced code blocks, which a
naive line-regex split does not. `loadMarkdownChunks` then applies `MarkdownTextSplitter` on
top, so chunks follow the document's structure first and a size cap second.

**On `UnstructuredMarkdownLoader`:** that class is Python-only. The JavaScript equivalent,
`UnstructuredLoader` in `@langchain/community`, is a *client for a separate Unstructured API
server* — it cannot parse a file locally, so an example built on it would not run without
standing up that service first. `MarkdownSectionLoader` covers what people actually reach for
it for: heading-aware sections instead of one undifferentiated blob. If you need Unstructured's
full element model (tables, images, page breaks), run its server and point `UnstructuredLoader`
at it.

The example finishes by filing the loaded chunks into a LangGraph store — the same API as
example 03, because a loaded document is long-term memory the agent did not have to learn.

## Layout

```
examples/langchain-memory/
├── src/
│   ├── 01-short-term-sqlite.ts    short-term memory, persisted to SQLite
│   ├── 02-short-term-redis.ts     the same, on Redis
│   ├── 03-long-term-store.ts      LangGraph store as long-term memory
│   ├── 04-sessions.ts             session ids, registry, resume, delete
│   ├── 05-chat-history.ts         transcript storage and retrieval
│   ├── 06-prompts.ts              JSON / YAML / Hub prompt persistence
│   ├── 07-file-handling.ts        JSON and Markdown into Documents
│   └── lib/                       the reusable pieces, each with tests
│       ├── model.ts                   offline echo model / real model switch
│       ├── checkpoint-backend.ts      storage interface for the saver
│       ├── persistent-saver.ts        checkpointer that survives a restart
│       ├── sqlite-checkpoint-backend.ts
│       ├── redis-checkpoint-backend.ts
│       ├── sqlite-store.ts            BaseStore on node:sqlite
│       ├── sqlite-chat-history.ts     BaseListChatMessageHistory on node:sqlite
│       ├── sessions.ts                session registry
│       ├── prompts.ts                 prompt files + hub
│       └── loaders.ts                 JSON and Markdown loaders
├── prompts/                       checked-in prompt specs
├── data/session.json              fixture for example 07
├── docs/knowledge.md              fixture for example 07
└── .data/                         generated at runtime, gitignored
```

## Relationship to the rest of this repo

`demo/teams-acp/` is the other LangChain code here: a [deep
agent](https://docs.langchain.com/oss/javascript/deepagents/acp) supervising a team of ACP
agents, using a filesystem backend for shared notes under `.teams/<session>/`. It is an
application; this directory is the memory layer underneath one, written out in isolation.
