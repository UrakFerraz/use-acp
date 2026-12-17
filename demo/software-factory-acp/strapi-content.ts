/**
 * Safe edits to existing Strapi entries, through Strapi's own MCP server.
 *
 * Strapi's `update_<type>` / `write_<type>` replace the whole entry: a write built from partial
 * data (list_<type> carries no relations; a hand-written dynamic zone drops some) empties the
 * relations and media it leaves out. So an agent only says WHAT to change (field edits, by path),
 * and this code makes the write: it reads the full draft, changes those fields, writes it back,
 * checks that every relation and image outside the edited fields is still there (discarding the
 * draft if not), then publishes and reads the published entry back.
 */

export interface McpTool {
  name: string;
  inputSchema: { properties?: Record<string, unknown> };
}

export interface StrapiMcp {
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
  tools(): Promise<McpTool[]>;
}

export class StrapiContentError extends Error {}

/** A JSON-RPC client for Strapi's MCP endpoint (streamable HTTP, one session) */
export function strapiMcp(url: string, token: string, fetchFn: typeof fetch = fetch): StrapiMcp {
  let session: string | undefined;
  let id = 0;
  let ready: Promise<void> | undefined;
  const post = async (body: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
    const res = await fetchFn(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    if (!res.ok) throw new StrapiContentError(`Strapi MCP answered ${res.status} at ${url}`);
    if (!("id" in body)) return null;
    const text = await res.text();
    const line = text.trimStart().startsWith("{")
      ? text
      : text
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5))
          .pop();
    if (!line) throw new StrapiContentError("Strapi MCP sent an empty reply");
    const reply = JSON.parse(line) as { error?: unknown; result?: Record<string, unknown> };
    if (reply.error) throw new StrapiContentError(`Strapi MCP: ${JSON.stringify(reply.error)}`);
    return reply.result ?? {};
  };
  const rpc = async (method: string, params: Record<string, unknown>) => {
    ready ??= (async () => {
      await post({
        id: ++id,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "software-factory", version: "1" },
        },
      });
      await post({ method: "notifications/initialized", params: {} });
    })();
    await ready;
    return (await post({ id: ++id, method, params })) ?? {};
  };
  return {
    async call(name, args) {
      const result = await rpc("tools/call", { name, arguments: args });
      const content = result.content as Array<{ text?: string }> | undefined;
      if (result.isError) {
        throw new StrapiContentError(`${name}: ${content?.[0]?.text ?? "failed"}`);
      }
      return result.structuredContent ?? JSON.parse(content?.[0]?.text ?? "null");
    },
    async tools() {
      return ((await rpc("tools/list", {})).tools ?? []) as McpTool[];
    },
  };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Doc = Record<string, Json>;

/** Fields Strapi manages itself: never part of a write */
const SYSTEM_KEYS = new Set([
  "id",
  "documentId",
  "createdAt",
  "updatedAt",
  "publishedAt",
  "locale",
  "createdBy",
  "updatedBy",
  "localizations",
  "status",
]);

const isObject = (v: unknown): v is Record<string, Json> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An uploaded file, as get_<type> returns it */
export const isMedia = (v: unknown): v is Record<string, Json> =>
  isObject(v) && typeof v.url === "string" && typeof v.mime === "string";

/** A related entry, as get_<type> returns it: `{ documentId, locale? }` */
const isRelation = (v: unknown): v is Record<string, Json> =>
  isObject(v) && typeof v.documentId === "string" && !isMedia(v);

/**
 * The entry as a write takes it: no system fields, no nulls (the MCP's input schemas refuse
 * them), files as their ids, related entries as `{ documentId, locale }`, and components without
 * their row ids (the MCP refuses some, and Strapi makes new rows on a write anyway).
 */
export function writable(doc: Doc): Doc {
  const clean = (v: Json): Json | undefined => {
    if (v === null) return undefined;
    if (Array.isArray(v)) {
      return v.map(clean).filter((x): x is Json => x !== undefined);
    }
    if (isMedia(v)) return v.id ?? null;
    if (isRelation(v)) {
      return v.locale
        ? { documentId: v.documentId, locale: v.locale }
        : { documentId: v.documentId };
    }
    if (isObject(v)) {
      const out: Record<string, Json> = {};
      for (const [k, x] of Object.entries(v)) {
        if (k === "id") continue;
        const c = clean(x);
        if (c !== undefined) out[k] = c;
      }
      return out;
    }
    return v;
  };
  const out: Doc = {};
  for (const [k, v] of Object.entries(doc)) {
    if (SYSTEM_KEYS.has(k)) continue;
    const c = clean(v);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

const segments = (path: string) => path.split(".").filter(Boolean);

/** The value at a dotted path (`dynamic_zone.0.CTAs.1.text`), or undefined */
export function valueAt(doc: Json, path: string): Json | undefined {
  let at: Json | undefined = doc;
  for (const key of segments(path)) {
    if (Array.isArray(at)) at = at[Number(key)];
    else if (isObject(at)) at = at[key];
    else return undefined;
  }
  return at;
}

/** Sets a field that exists; a path to nowhere is an error, never a new field */
export function setAt(doc: Doc, path: string, value: Json): void {
  const keys = segments(path);
  if (keys.length === 0) throw new StrapiContentError("an edit needs a path");
  if (SYSTEM_KEYS.has(keys[0] as string)) {
    throw new StrapiContentError(`${path}: Strapi manages that field`);
  }
  let parent: Json = doc;
  keys.forEach((key, n) => {
    const here = keys.slice(0, n + 1).join(".");
    const last = n === keys.length - 1;
    if (Array.isArray(parent)) {
      const i = Number(key);
      if (!Number.isInteger(i) || i < 0 || i >= parent.length) {
        throw new StrapiContentError(
          `${path}: no item ${key} at ${here} (the list has ${parent.length})`,
        );
      }
      if (last) parent[i] = value;
      else parent = parent[i] as Json;
      return;
    }
    if (!isObject(parent) || !(key in parent)) {
      throw new StrapiContentError(`${path}: no field ${here} in the entry`);
    }
    if (last) parent[key] = value;
    else parent = parent[key] as Json;
  });
}

/**
 * Every relation and file in the entry, by path: `dynamic_zone.4.logos` -> its documentIds.
 * Paths are positional, so they survive the component rows a write recreates.
 */
export function inventory(doc: Json, path = ""): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (v: Json, at: string) => {
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every((x) => isRelation(x) || isMedia(x))) {
        found.set(at, v.map(identity).join(","));
        return;
      }
      for (const [i, x] of v.entries()) walk(x, `${at}.${i}`);
      return;
    }
    if (isMedia(v) || isRelation(v)) {
      found.set(at, identity(v));
      return;
    }
    if (isObject(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (k === "localizations" || k === "createdBy" || k === "updatedBy") continue;
        walk(x, at ? `${at}.${k}` : k);
      }
    }
  };
  // the entry itself has a documentId too: walk its fields, never take it for a relation
  if (isObject(doc) && !path) {
    for (const [k, x] of Object.entries(doc)) {
      if (!SYSTEM_KEYS.has(k)) walk(x, k);
    }
  } else walk(doc, path);
  return found;
}

function identity(v: Json): string {
  if (isMedia(v)) return `file:${v.id}`;
  if (isRelation(v)) return `${v.documentId}${v.locale ? `@${v.locale}` : ""}`;
  return String(v);
}

/** One field to change in one entry, as lp_content's editor reports it */
export interface FieldEdit {
  /** the content type's API id: page, global, article */
  type: string;
  /** the entry's documentId; empty for a single type */
  document_id?: string;
  locale: string;
  /** dotted path from the entry's root: `dynamic_zone.0.CTAs.1.text`, `seo.metaImage` */
  path: string;
  /** the new value: text, a number, true/false, or a file id for an image */
  value: Json;
}

export interface EntryResult {
  type: string;
  document_id: string;
  locale: string;
  paths: string[];
}

interface Tools {
  get: string;
  write: string;
  publish: string;
  discard: string;
  single: boolean;
}

async function toolsFor(mcp: StrapiMcp, type: string): Promise<Tools> {
  const all = new Map((await mcp.tools()).map((t) => [t.name, t]));
  const get = all.get(`get_${type}`);
  const write = all.get(`update_${type}`) ?? all.get(`write_${type}`);
  if (!get || !write || !all.has(`publish_${type}`) || !all.has(`discard_${type}_draft`)) {
    throw new StrapiContentError(`Strapi's MCP has no tools to edit and publish "${type}"`);
  }
  return {
    get: get.name,
    write: write.name,
    publish: `publish_${type}`,
    discard: `discard_${type}_draft`,
    single: !("documentId" in (get.inputSchema.properties ?? {})),
  };
}

const unwrap = (r: unknown): Doc | null => {
  const d = isObject(r) && "data" in r ? r.data : r;
  return isObject(d) ? (d as Doc) : null;
};

/** Paths under an edited one (the edit may replace a whole list or component) */
const under = (path: string, edited: string[]) =>
  edited.some((e) => path === e || path.startsWith(`${e}.`) || e.startsWith(`${path}.`));

/**
 * Applies the edits, entry by entry: read the draft, change the fields, write, check nothing else
 * was lost, publish, read back. An entry with unpublished changes of its own is refused (publishing
 * would put someone's half-done work live), and a check that fails discards the draft, so the live
 * site keeps what it had.
 */
export async function applyEdits(
  mcp: StrapiMcp,
  edits: FieldEdit[],
  log: (line: string) => void = () => {},
): Promise<EntryResult[]> {
  const groups = new Map<string, FieldEdit[]>();
  for (const e of edits) {
    const key = `${e.type}\u0000${e.document_id ?? ""}\u0000${e.locale}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const results: EntryResult[] = [];
  for (const group of groups.values()) {
    const { type, document_id: documentId = "", locale } = group[0] as FieldEdit;
    const tools = await toolsFor(mcp, type);
    const target = tools.single ? { locale } : { documentId, locale };
    const name = tools.single ? `${type} (${locale})` : `${type} ${documentId} (${locale})`;
    if (!tools.single && !documentId)
      throw new StrapiContentError(`${type}: an edit needs its document_id`);

    const draft = unwrap(await mcp.call(tools.get, { ...target, status: "draft" }));
    if (!draft) throw new StrapiContentError(`${name}: not found`);
    if (draft.status === "modified") {
      throw new StrapiContentError(
        `${name} has unpublished changes of its own: publish or discard them in Strapi's admin first`,
      );
    }
    const paths = group.map((e) => e.path);
    for (const e of group) setAt(draft, e.path, e.value);
    const before = inventory(draft);

    await mcp.call(tools.write, { ...target, data: writable(draft) });
    const written = unwrap(await mcp.call(tools.get, { ...target, status: "draft" }));
    const lost: string[] = [];
    const after = inventory(written ?? {});
    for (const [path, ids] of before) {
      if (under(path, paths)) continue;
      if (after.get(path) !== ids)
        lost.push(`${path} (was ${ids}, now ${after.get(path) ?? "empty"})`);
    }
    for (const e of group) {
      const now = valueAt(written ?? {}, e.path);
      const wanted = isMedia(now) ? now.id : now;
      if (typeof e.value !== "object" && wanted !== e.value) {
        lost.push(`${e.path} reads ${JSON.stringify(now)}, not ${JSON.stringify(e.value)}`);
      }
    }
    if (lost.length > 0) {
      await mcp.call(tools.discard, target).catch(() => {});
      throw new StrapiContentError(
        `${name}: the write changed more than asked, so its draft was discarded: ${lost.join("; ")}`,
      );
    }

    await mcp.call(tools.publish, target);
    const live = unwrap(await mcp.call(tools.get, { ...target, status: "published" }));
    for (const e of group) {
      const now = valueAt(live ?? {}, e.path);
      if (typeof e.value !== "object" && (isMedia(now) ? now.id : now) !== e.value) {
        throw new StrapiContentError(
          `${name}: published, but ${e.path} reads ${JSON.stringify(now)}`,
        );
      }
    }
    log(`${name}: ${paths.join(", ")} published`);
    results.push({ type, document_id: String(draft.documentId ?? documentId), locale, paths });
  }
  return results;
}
