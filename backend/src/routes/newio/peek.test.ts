import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createApp } from "../../app.ts";
import { migrate } from "../../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../../db/test-db.ts";
import type { Db } from "../../db.ts";
import { ActivityBuffer } from "../../newio/activity-buffer.ts";
import type {
  NewioAccount,
  NewioActivity,
  NewioAgent,
  NewioConversation,
  NewioMessage,
} from "../../newio/contract.ts";

const DAEMON = "peek-daemon-token";

describe("ActivityBuffer", () => {
  const item = (n: number): NewioActivity => ({
    id: `a${n}`,
    at: new Date(n).toISOString(),
    route_key: "hub",
    type: "text",
    text: String(n),
  });

  test("keeps the newest items, oldest first, within its limit", () => {
    const buffer = new ActivityBuffer(3);
    buffer.push("agent", [item(1), item(2)]);
    buffer.push("agent", [item(3), item(4)]);
    expect(buffer.list("agent").map((a) => a.id)).toEqual(["a2", "a3", "a4"]);
    expect(buffer.list("other")).toEqual([]);
    buffer.clear("agent");
    expect(buffer.list("agent")).toEqual([]);
  });
});

describe.skipIf(!DATABASE_URL)("Peek (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;
  let server: Server;
  let base: string;
  let owner: NewioAccount;
  let friend: NewioAccount;
  let stranger: NewioAccount;
  let agent: NewioAgent;
  let ownerDm: string;
  let friendDm: string;

  async function call<T = Record<string, unknown>>(
    as: NewioAccount | "daemon" | null,
    method: string,
    route: string,
    body?: unknown,
  ): Promise<{ status: number; body: T; allow: string | null }> {
    const headers: Record<string, string> = {};
    if (as === "daemon") headers.authorization = `Bearer ${DAEMON}`;
    else if (as) headers["x-newio-account"] = as.id;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as T, allow: res.headers.get("allow") };
  }

  async function human(username: string): Promise<NewioAccount> {
    return (
      await call<{ account: NewioAccount }>(null, "POST", "/accounts", {
        username,
        display_name: username,
      })
    ).body.account;
  }

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
    server = createApp(db, { newio: { daemonToken: DAEMON } }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/newio`;

    owner = await human("peek_owner");
    friend = await human("peek_friend");
    stranger = await human("peek_stranger");
    agent = (
      await call<{ agent: NewioAgent }>(owner, "POST", "/agents", {
        username: "peek_agent",
        display_name: "Peeked Agent",
      })
    ).body.agent;
    await call(owner, "PATCH", `/agents/${agent.id}`, { dm_allowlist: "contacts" });
    await call(owner, "PUT", `/agents/${agent.id}/runtime`, { type: "scripted", cwd: "/tmp" });

    // The agent's DM with its owner, holding one public reply and one owner-only thought
    ownerDm = (
      await call<{ conversation_id: string }>(
        "daemon",
        "POST",
        `/daemon/agents/${agent.id}/owner-dm`,
      )
    ).body.conversation_id;
    await call("daemon", "POST", `/daemon/agents/${agent.id}/messages`, {
      conversation_id: ownerDm,
      kind: "text",
      body: "public reply",
    });
    await call("daemon", "POST", `/daemon/agents/${agent.id}/messages`, {
      conversation_id: ownerDm,
      kind: "thought",
      body: "private thought",
      visible_to: owner.id,
    });

    // A DM between the agent and a friend, which the owner is not part of
    await call(friend, "POST", "/friend-requests", { username: "peek_agent" });
    const requests = await call<{ incoming: Array<{ id: string }> }>(
      owner,
      "GET",
      `/friend-requests?for=${agent.id}`,
    );
    await call(owner, "POST", `/friend-requests/${requests.body.incoming[0]?.id}/accept`);
    friendDm = (
      await call<{ conversation: NewioConversation }>(friend, "POST", "/conversations", {
        kind: "dm",
        usernames: ["peek_agent"],
      })
    ).body.conversation.id;
    await call(friend, "POST", `/conversations/${friendDm}/messages`, { body: "hi agent" });
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await drop();
  });

  const peek = (route: string) => `/peek/${agent.id}${route}`;

  test("only the owner may peek", async () => {
    expect((await call(owner, "GET", peek("/profile"))).status).toBe(200);
    expect((await call(friend, "GET", peek("/profile"))).status).toBe(403);
    expect((await call(stranger, "GET", peek("/conversations"))).status).toBe(403);
    expect((await call(null, "GET", peek("/conversations"))).status).toBe(401);
  });

  test.each([
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
  ])("%s is refused: Peek is read-only", async (method) => {
    for (const route of [
      "/conversations",
      `/conversations/${ownerDm}/messages`,
      "/contacts",
      "/memory",
    ]) {
      const res = await call(
        owner,
        method,
        peek(route),
        method === "DELETE" ? undefined : { body: "x" },
      );
      expect(res.status).toBe(405);
      expect(res.allow).toBe("GET");
    }
  });

  test("it shows the agent's conversations, including one the owner isn't in", async () => {
    const res = await call<{ conversations: NewioConversation[] }>(
      owner,
      "GET",
      peek("/conversations"),
    );
    expect(res.body.conversations.map((c) => c.id).sort()).toEqual([ownerDm, friendDm].sort());
    // The owner's own list doesn't have the agent's DM with the friend
    const own = await call<{ conversations: NewioConversation[] }>(owner, "GET", "/conversations");
    expect(own.body.conversations.map((c) => c.id)).not.toContain(friendDm);

    const messages = await call<{ messages: NewioMessage[] }>(
      owner,
      "GET",
      peek(`/conversations/${friendDm}/messages`),
    );
    expect(messages.body.messages.map((m) => m.body)).toEqual(["hi agent"]);
  });

  test("it shows what the agent's account sees: never the owner's private rows", async () => {
    const asAgent = await call<{ messages: NewioMessage[] }>(
      owner,
      "GET",
      peek(`/conversations/${ownerDm}/messages`),
    );
    expect(asAgent.body.messages.map((m) => m.body)).toEqual(["public reply"]);
    const asOwner = await call<{ messages: NewioMessage[] }>(
      owner,
      "GET",
      `/conversations/${ownerDm}/messages`,
    );
    expect(asOwner.body.messages.map((m) => m.body)).toContain("private thought");
  });

  test("peeking leaves no trace: the agent's unread state doesn't move", async () => {
    const before = await db.query(
      "SELECT conversation_id, last_read_cursor FROM newio_members WHERE account_id = $1 ORDER BY 1",
      [agent.id],
    );
    const events = await db.query("SELECT count(*)::int AS n FROM newio_events");
    for (const route of [
      "/conversations",
      `/conversations/${friendDm}`,
      `/conversations/${friendDm}/messages`,
      "/contacts",
      "/friend-requests",
      "/sessions",
      "/activity",
      "/crons",
      "/memory",
    ]) {
      expect((await call(owner, "GET", peek(route))).status).toBe(200);
    }
    const after = await db.query(
      "SELECT conversation_id, last_read_cursor FROM newio_members WHERE account_id = $1 ORDER BY 1",
      [agent.id],
    );
    expect(after.rows).toEqual(before.rows);
    // The friend's message is still unread for the agent
    const conversations = await call<{ conversations: NewioConversation[] }>(
      owner,
      "GET",
      peek("/conversations"),
    );
    expect(conversations.body.conversations.find((c) => c.id === friendDm)?.unread).toBe(1);
    const eventsAfter = await db.query("SELECT count(*)::int AS n FROM newio_events");
    expect(eventsAfter.rows).toEqual(events.rows);
  });

  test("the connector's activity reaches the owner's Peek, in order", async () => {
    const items: NewioActivity[] = [
      {
        id: "x1",
        at: new Date().toISOString(),
        route_key: "hub",
        type: "turn_start",
        text: "<newio_event>hi</newio_event>",
      },
      {
        id: "x2",
        at: new Date().toISOString(),
        route_key: "hub",
        type: "tool_call",
        text: "mcp__newio__list_contacts",
      },
    ];
    expect(
      (await call("daemon", "POST", `/daemon/agents/${agent.id}/activity`, { items })).status,
    ).toBe(200);
    const res = await call<{ activity: NewioActivity[] }>(owner, "GET", peek("/activity"));
    expect(res.body.activity.map((a) => a.id)).toEqual(["x1", "x2"]);
    expect((await call(friend, "GET", peek("/activity"))).status).toBe(403);
  });
});
