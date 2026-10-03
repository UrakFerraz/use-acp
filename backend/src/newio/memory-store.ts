import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.ts";
import type { NewioMemoryResponse, NewioMemoryScope } from "./contract.ts";
import { iso } from "./db.ts";
import { limitReached, notFound } from "./errors.ts";
import { type MemoryScope, memoryLimitError } from "./memory.ts";

interface MemoryRow {
  id: string;
  scope: MemoryScope;
  scope_key: string;
  kind: "summary" | "fact";
  text: string;
  updated_at: Date;
}

function emptyScope(scope: MemoryScope, scope_key: string, label: string): NewioMemoryScope {
  return { scope, scope_key, label, summary: null, facts: [] };
}

/**
 * An agent's whole memory, grouped by scope: global, then one entry per person and per
 * conversation it remembers something about. Conversation scopes are labelled by their title.
 */
export async function loadMemory(db: Queryable, agentId: string): Promise<NewioMemoryResponse> {
  const [{ rows }, enabled] = await Promise.all([
    db.query(
      "SELECT * FROM newio_memory WHERE agent_id = $1 ORDER BY scope, scope_key, updated_at",
      [agentId],
    ),
    db.query("SELECT memory_enabled FROM newio_accounts WHERE id = $1", [agentId]),
  ]);
  const typed = rows as MemoryRow[];
  const conversationIds = [
    ...new Set(typed.filter((row) => row.scope === "conversation").map((row) => row.scope_key)),
  ];
  const titles = new Map<string, string>();
  if (conversationIds.length) {
    const found = await db.query(
      "SELECT id, COALESCE(title, 'Direct message') AS title FROM newio_conversations WHERE id = ANY($1)",
      [conversationIds],
    );
    for (const row of found.rows as Array<{ id: string; title: string }>)
      titles.set(row.id, row.title);
  }

  const global = emptyScope("global", "", "Global");
  const scopes = new Map<string, NewioMemoryScope>();
  for (const row of typed) {
    let target = global;
    if (row.scope !== "global") {
      const key = `${row.scope}:${row.scope_key}`;
      const label =
        row.scope === "user" ? `@${row.scope_key}` : (titles.get(row.scope_key) ?? "Conversation");
      target = scopes.get(key) ?? emptyScope(row.scope, row.scope_key, label);
      scopes.set(key, target);
    }
    if (row.kind === "summary") target.summary = row.text;
    else target.facts.push({ id: row.id, text: row.text, updated_at: iso(row.updated_at) });
  }
  const all = [...scopes.values()];
  return {
    enabled: Boolean((enabled.rows[0] as { memory_enabled?: boolean } | undefined)?.memory_enabled),
    global,
    users: all.filter((scope) => scope.scope === "user"),
    conversations: all.filter((scope) => scope.scope === "conversation"),
  };
}

async function scopeState(db: Queryable, agentId: string, scope: MemoryScope, key: string) {
  const { rows } = await db.query(
    "SELECT * FROM newio_memory WHERE agent_id = $1 AND scope = $2 AND scope_key = $3",
    [agentId, scope, key],
  );
  const typed = rows as MemoryRow[];
  return {
    summary: typed.find((row) => row.kind === "summary")?.text ?? null,
    facts: typed.filter((row) => row.kind === "fact"),
  };
}

function check(scope: MemoryScope, summary: string | null, facts: string[]): void {
  const error = memoryLimitError(scope, summary, facts);
  if (error) throw limitReached(error);
}

export async function addFact(
  db: Queryable,
  agentId: string,
  scope: MemoryScope,
  key: string,
  text: string,
): Promise<string> {
  const state = await scopeState(db, agentId, scope, key);
  check(scope, state.summary, [...state.facts.map((fact) => fact.text), text]);
  const id = randomUUID();
  await db.query(
    `INSERT INTO newio_memory (id, agent_id, scope, scope_key, kind, text)
     VALUES ($1, $2, $3, $4, 'fact', $5)`,
    [id, agentId, scope, key, text],
  );
  return id;
}

/** The fact, which must belong to the agent (and to `onlyScope`, when given) */
async function requireFact(db: Queryable, agentId: string, id: string, onlyScope?: MemoryScope) {
  const { rows } = await db.query(
    "SELECT * FROM newio_memory WHERE id = $1 AND agent_id = $2 AND kind = 'fact'",
    [id, agentId],
  );
  const row = rows[0] as MemoryRow | undefined;
  if (!row || (onlyScope && row.scope !== onlyScope)) throw notFound("No such fact");
  return row;
}

export async function updateFact(
  db: Queryable,
  agentId: string,
  id: string,
  text: string,
  onlyScope?: MemoryScope,
): Promise<void> {
  const row = await requireFact(db, agentId, id, onlyScope);
  const state = await scopeState(db, agentId, row.scope, row.scope_key);
  check(
    row.scope,
    state.summary,
    state.facts.map((fact) => (fact.id === id ? text : fact.text)),
  );
  await db.query("UPDATE newio_memory SET text = $2, updated_at = now() WHERE id = $1", [id, text]);
}

export async function deleteFact(
  db: Queryable,
  agentId: string,
  id: string,
  onlyScope?: MemoryScope,
): Promise<void> {
  await requireFact(db, agentId, id, onlyScope);
  await db.query("DELETE FROM newio_memory WHERE id = $1", [id]);
}

/** Sets (or, with an empty text, clears) a scope's summary */
export async function setSummary(
  db: Queryable,
  agentId: string,
  scope: MemoryScope,
  key: string,
  text: string,
): Promise<void> {
  const state = await scopeState(db, agentId, scope, key);
  const summary = text.trim() || null;
  check(
    scope,
    summary,
    state.facts.map((fact) => fact.text),
  );
  await db.query(
    `DELETE FROM newio_memory WHERE agent_id = $1 AND scope = $2 AND scope_key = $3 AND kind = 'summary'`,
    [agentId, scope, key],
  );
  if (summary) {
    await db.query(
      `INSERT INTO newio_memory (id, agent_id, scope, scope_key, kind, text)
       VALUES ($1, $2, $3, $4, 'summary', $5)`,
      [randomUUID(), agentId, scope, key, summary],
    );
  }
}
