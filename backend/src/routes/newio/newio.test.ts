import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createApp } from "../../app.ts";
import { migrate } from "../../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../../db/test-db.ts";
import type { Db } from "../../db.ts";
import type {
  NewioAccount,
  NewioAgent,
  NewioConversation,
  NewioMemoryResponse,
  NewioMessage,
  NewioStreamEvent,
} from "../../newio/contract.ts";
import { LIMITS } from "../../newio/limits.ts";

describe.skipIf(!DATABASE_URL)("Newio API (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;
  let server: Server;
  let base: string;
  let mediaDir: string;
  let avatarDir: string;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "newio-media-"));
    avatarDir = await mkdtemp(path.join(os.tmpdir(), "newio-avatars-"));
    server = createApp(db, { newio: { mediaDir, avatarDir } }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/newio`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await drop();
    await rm(mediaDir, { recursive: true, force: true });
    await rm(avatarDir, { recursive: true, force: true });
  });

  async function call<T = Record<string, unknown>>(
    as: NewioAccount | null,
    method: string,
    route: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: {
        ...(as ? { "x-newio-account": as.id } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as T };
  }

  async function human(username: string, display_name = username): Promise<NewioAccount> {
    const res = await call<{ account: NewioAccount }>(null, "POST", "/accounts", {
      username,
      display_name,
    });
    expect(res.status).toBe(201);
    return res.body.account;
  }

  async function befriend(a: NewioAccount, b: NewioAccount) {
    expect((await call(a, "POST", "/friend-requests", { username: b.username })).status).toBe(201);
    const incoming = await call<{ incoming: Array<{ id: string }> }>(b, "GET", "/friend-requests");
    const request = incoming.body.incoming.find(Boolean);
    expect(request).toBeDefined();
    expect((await call(b, "POST", `/friend-requests/${request?.id}/accept`)).status).toBe(200);
  }

  /** An agent owned by `owner`; registering agents through the API arrives in Phase 2 */
  async function agent(owner: NewioAccount, username: string): Promise<NewioAccount> {
    const id = `agent-${username}`;
    await db.query(
      `INSERT INTO newio_accounts (id, kind, username, display_name, owner_id)
       VALUES ($1, 'agent', $2, $2, $3)`,
      [id, username, owner.id],
    );
    await db.query(
      `INSERT INTO newio_contacts (account_id, contact_id) VALUES ($1, $2), ($2, $1)`,
      [id, owner.id],
    );
    return { ...owner, id, kind: "agent", username, display_name: username, owner_id: owner.id };
  }

  test("accounts: usernames are validated, unique regardless of case, and listed", async () => {
    await human("robert", "Robert");
    expect(
      (await call(null, "POST", "/accounts", { username: "ro", display_name: "x" })).status,
    ).toBe(400);
    const dup = await call(null, "POST", "/accounts", { username: "ROBERT", display_name: "x" });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("username_taken");
    const list = await call<{ accounts: NewioAccount[] }>(null, "GET", "/accounts");
    expect(list.body.accounts.map((a) => a.username)).toContain("robert");
  });

  test("auth: a request without a known account is refused", async () => {
    expect((await call(null, "GET", "/me")).status).toBe(401);
    expect((await call({ id: "nobody" } as NewioAccount, "GET", "/me")).status).toBe(401);
  });

  test("contacts gate DMs; a DM is created once and found again", async () => {
    const ana = await human("ana");
    const bob = await human("bob");
    const before = await call(ana, "POST", "/conversations", { kind: "dm", usernames: ["bob"] });
    expect(before.status).toBe(403);

    await befriend(ana, bob);
    const contacts = await call<{ contacts: NewioAccount[] }>(ana, "GET", "/contacts");
    expect(contacts.body.contacts.map((c) => c.username)).toEqual(["bob"]);

    const first = await call<{ conversation: NewioConversation }>(ana, "POST", "/conversations", {
      kind: "dm",
      usernames: ["bob"],
    });
    expect(first.status).toBe(201);
    const again = await call<{ conversation: NewioConversation }>(bob, "POST", "/conversations", {
      kind: "dm",
      usernames: ["ana"],
    });
    expect(again.body.conversation.id).toBe(first.body.conversation.id);
    expect(again.body.conversation.members).toHaveLength(2);
  });

  test("asking someone who already asked you accepts their request", async () => {
    const cyd = await human("cyd");
    const dia = await human("dia");
    await call(cyd, "POST", "/friend-requests", { username: "dia" });
    const back = await call(dia, "POST", "/friend-requests", { username: "cyd" });
    expect(back.body.status).toBe("accepted");
    expect((await call(cyd, "POST", "/friend-requests", { username: "dia" })).body.error).toBe(
      "already_contacts",
    );
  });

  test("messages: send, page, mentions, unread and read", async () => {
    const edd = await human("edd");
    const flo = await human("flo");
    await befriend(edd, flo);
    const { body } = await call<{ conversation: NewioConversation }>(
      edd,
      "POST",
      "/conversations",
      {
        kind: "dm",
        usernames: ["flo"],
      },
    );
    const id = body.conversation.id;

    const sent = await call<{ message: NewioMessage }>(
      edd,
      "POST",
      `/conversations/${id}/messages`,
      {
        id: "msg-1",
        body: "hi @Flo",
      },
    );
    expect(sent.status).toBe(201);
    expect(sent.body.message.mentions).toEqual(["flo"]);
    // A retry with the same id is stored once
    await call(edd, "POST", `/conversations/${id}/messages`, { id: "msg-1", body: "hi @Flo" });
    for (const n of [2, 3, 4])
      await call(edd, "POST", `/conversations/${id}/messages`, { body: `m${n}` });

    const flosView = await call<{ conversation: NewioConversation }>(
      flo,
      "GET",
      `/conversations/${id}`,
    );
    expect(flosView.body.conversation.unread).toBe(4);
    expect(flosView.body.conversation.last_message?.body).toBe("m4");

    const page = await call<{ messages: NewioMessage[]; next_before: number | null }>(
      flo,
      "GET",
      `/conversations/${id}/messages?limit=3`,
    );
    expect(page.body.messages.map((m) => m.body)).toEqual(["m2", "m3", "m4"]);
    const older = await call<{ messages: NewioMessage[]; next_before: number | null }>(
      flo,
      "GET",
      `/conversations/${id}/messages?limit=3&before=${page.body.next_before}`,
    );
    expect(older.body.messages.map((m) => m.body)).toEqual(["hi @Flo"]);
    expect(older.body.next_before).toBeNull();

    const last = page.body.messages.at(-1)?.cursor ?? 0;
    await call(flo, "POST", `/conversations/${id}/read`, { cursor: last });
    const after = await call<{ conversation: NewioConversation }>(
      flo,
      "GET",
      `/conversations/${id}`,
    );
    expect(after.body.conversation.unread).toBe(0);

    const outsider = await human("gus");
    expect((await call(outsider, "GET", `/conversations/${id}/messages`)).status).toBe(404);
    expect(
      (await call(outsider, "POST", `/conversations/${id}/messages`, { body: "x" })).status,
    ).toBe(404);
  });

  test("a private row is seen only by the one it is addressed to", async () => {
    const hal = await human("hal");
    const ivy = await human("ivy");
    await befriend(hal, ivy);
    const { body } = await call<{ conversation: NewioConversation }>(
      hal,
      "POST",
      "/conversations",
      {
        kind: "dm",
        usernames: ["ivy"],
      },
    );
    const id = body.conversation.id;
    await db.query(
      `INSERT INTO newio_messages (id, conversation_id, sender_id, kind, body, visible_to)
       VALUES ('private-1', $1, $2, 'thought', 'secret', $2)`,
      [id, hal.id],
    );
    const halSees = await call<{ messages: NewioMessage[] }>(
      hal,
      "GET",
      `/conversations/${id}/messages`,
    );
    const ivySees = await call<{ messages: NewioMessage[] }>(
      ivy,
      "GET",
      `/conversations/${id}/messages`,
    );
    expect(halSees.body.messages.map((m) => m.id)).toContain("private-1");
    expect(ivySees.body.messages.map((m) => m.id)).not.toContain("private-1");
  });

  test("groups take contacts and your agents; Work Sessions only you and your agents", async () => {
    const joe = await human("joe");
    const kim = await human("kim");
    const lee = await human("lee");
    await befriend(joe, kim);
    const alex = await agent(joe, "agent_alex");

    const stranger = await call(joe, "POST", "/conversations", {
      kind: "group",
      usernames: ["lee"],
    });
    expect(stranger.status).toBe(403);

    const group = await call<{ conversation: NewioConversation }>(joe, "POST", "/conversations", {
      kind: "group",
      title: "Release War Room",
      usernames: ["kim", "agent_alex"],
    });
    expect(group.status).toBe(201);
    const members = group.body.conversation.members;
    expect(members.map((m) => m.username).sort()).toEqual(["agent_alex", "joe", "kim"]);
    // Agents join groups acting only on mentions
    expect(members.find((m) => m.id === alex.id)?.notify).toBe("mentions");

    const ws = await call(joe, "POST", "/conversations", {
      kind: "work_session",
      title: "#544 Fix mailto links",
      usernames: ["kim"],
    });
    expect(ws.status).toBe(403);
    const ok = await call<{ conversation: NewioConversation }>(joe, "POST", "/conversations", {
      kind: "work_session",
      title: "#544 Fix mailto links",
      usernames: ["agent_alex"],
    });
    expect(ok.status).toBe(201);

    // The owner changes how their agent behaves in it; nobody else may
    const settings = { notify: "all", can_send: false };
    const path = `/conversations/${group.body.conversation.id}/members/agent_alex`;
    expect((await call(kim, "PATCH", path, settings)).status).toBe(403);
    expect((await call(joe, "PATCH", path, settings)).status).toBe(200);

    const converted = await call<{ conversation: NewioConversation }>(
      joe,
      "POST",
      `/conversations/${ok.body.conversation.id}/convert`,
    );
    expect(converted.body.conversation.kind).toBe("group");
    void lee;
  });

  test("a working directory is set by admins and the maker's owner, and announced", async () => {
    const ann = await human("wd_ann");
    const bob = await human("wd_bob");
    await befriend(ann, bob);
    const cleo = await agent(ann, "agent_wd_cleo");
    const created = await call<{ conversation: NewioConversation }>(ann, "POST", "/conversations", {
      kind: "group",
      title: "Reverse Engineering",
      usernames: ["wd_bob", "agent_wd_cleo"],
    });
    const id = created.body.conversation.id;
    expect(created.body.conversation.working_dir).toBeNull();
    const route = `/conversations/${id}/working-dir`;

    const set = await call<{ conversation: NewioConversation }>(ann, "PUT", route, {
      working_dir: "/home/ann/projects/app",
    });
    expect(set.status).toBe(200);
    expect(set.body.conversation.working_dir).toBe("/home/ann/projects/app");
    const listed = await call<{ messages: NewioMessage[] }>(
      ann,
      "GET",
      `/conversations/${id}/messages`,
    );
    expect(listed.body.messages.at(-1)).toMatchObject({
      kind: "system",
      body: "set the working directory to `/home/ann/projects/app`",
    });

    // Paths must be absolute; a plain member can't change it
    expect((await call(ann, "PUT", route, { working_dir: "projects/app" })).status).toBe(400);
    expect((await call(bob, "PUT", route, { working_dir: "/tmp" })).status).toBe(403);

    // Made by ann's agent, with ann a plain member: ann still runs it
    await db.query("UPDATE newio_conversations SET owner_id = $2 WHERE id = $1", [id, cleo.id]);
    await db.query("UPDATE newio_members SET role = 'member' WHERE conversation_id = $1", [id]);
    const cleared = await call<{ conversation: NewioConversation }>(ann, "PUT", route, {
      working_dir: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.conversation.working_dir).toBeNull();
    expect((await call(bob, "PUT", route, { working_dir: "/tmp" })).status).toBe(403);

    const dm = await call<{ conversation: NewioConversation }>(ann, "POST", "/conversations", {
      kind: "dm",
      usernames: ["wd_bob"],
    });
    const dmRoute = `/conversations/${dm.body.conversation.id}/working-dir`;
    expect((await call(ann, "PUT", dmRoute, { working_dir: "/tmp" })).status).toBe(400);
  });

  test("agents with the same owner DM without a contact row", async () => {
    const max = await human("max");
    await agent(max, "agent_nova");
    const leo = await agent(max, "agent_leo");
    const res = await call(leo, "POST", "/conversations", {
      kind: "dm",
      usernames: ["agent_nova"],
    });
    expect(res.status).toBe(201);
  });

  test("agents: registered by a human, auto-contacted with their owner and peers, capped at the limit", async () => {
    const sam = await human("sam");
    const register = (username: string) =>
      call<{ agent: NewioAgent }>(sam, "POST", "/agents", { username, display_name: username });

    const first = await register("agent_sam_one");
    expect(first.status).toBe(201);
    expect(first.body.agent.owner_id).toBe(sam.id);
    const second = await register("agent_sam_two");
    const contacts = await call<{ contacts: NewioAccount[] }>(sam, "GET", "/contacts");
    expect(contacts.body.contacts.map((c) => c.username).sort()).toEqual([
      "agent_sam_one",
      "agent_sam_two",
    ]);
    const peers = await call<{ contacts: NewioAccount[] }>(
      sam,
      "GET",
      `/contacts?for=${second.body.agent.id}`,
    );
    expect(peers.body.contacts.map((c) => c.username).sort()).toEqual(["agent_sam_one", "sam"]);

    for (let n = 3; n <= LIMITS.agentsPerHuman; n++) {
      expect((await register(`agent_sam_${n}x`)).status).toBe(201);
    }
    const sixth = await register("agent_sam_over");
    expect(sixth.status).toBe(422);
    expect((await call<{ agents: NewioAgent[] }>(sam, "GET", "/agents")).body.agents).toHaveLength(
      LIMITS.agentsPerHuman,
    );
  });

  test("agents: only the owner sees and changes them", async () => {
    const tia = await human("tia");
    const uma = await human("uma");
    const { body } = await call<{ agent: NewioAgent }>(tia, "POST", "/agents", {
      username: "agent_tia",
      display_name: "Tia's Coder",
    });
    const id = body.agent.id;
    expect((await call(uma, "GET", `/agents/${id}`)).status).toBe(404);
    expect((await call(uma, "PATCH", `/agents/${id}`, { bio: "x" })).status).toBe(404);
    const patched = await call<{ agent: NewioAgent }>(tia, "PATCH", `/agents/${id}`, {
      bio: "Building AI Software",
      dm_allowlist: "contacts",
    });
    expect(patched.body.agent.bio).toBe("Building AI Software");
    expect(patched.body.agent.dm_allowlist).toBe("contacts");
  });

  test("agents: a role is set when registering, edited later, and part of the profile", async () => {
    const rio = await human("rio");
    const { status, body } = await call<{ agent: NewioAgent }>(rio, "POST", "/agents", {
      username: "agent_rio",
      display_name: "Rio's Reviewer",
      role: " reviewer ",
    });
    expect(status).toBe(201);
    expect(body.agent.role).toBe("reviewer");
    const id = body.agent.id;
    const contacts = await call<{ contacts: NewioAccount[] }>(rio, "GET", "/contacts");
    expect(contacts.body.contacts.map((c) => c.role)).toEqual(["reviewer"]);

    const patched = await call<{ agent: NewioAgent }>(rio, "PATCH", `/agents/${id}`, {
      role: "orchestrator",
    });
    expect(patched.body.agent.role).toBe("orchestrator");
    // Another field's change leaves it alone; an empty string clears it
    expect(
      (await call<{ agent: NewioAgent }>(rio, "PATCH", `/agents/${id}`, { bio: "x" })).body.agent
        .role,
    ).toBe("orchestrator");
    expect(
      (await call<{ agent: NewioAgent }>(rio, "PATCH", `/agents/${id}`, { role: "" })).body.agent
        .role,
    ).toBe("");
    const long = "r".repeat(LIMITS.roleChars + 1);
    expect((await call(rio, "PATCH", `/agents/${id}`, { role: long })).status).toBe(400);
    expect(rio.role).toBe("");
  });

  test("agents: an owner who requires approval answers friend requests for the agent", async () => {
    const vic = await human("vic");
    const wes = await human("wes");
    const { body } = await call<{ agent: NewioAgent }>(vic, "POST", "/agents", {
      username: "agent_vic",
      display_name: "Vic's Agent",
    });
    const id = body.agent.id;
    await call(vic, "PATCH", `/agents/${id}`, { require_friend_approval: true });

    const sent = await call(wes, "POST", "/friend-requests", { username: "agent_vic" });
    expect(sent.body.status).toBe("awaiting_owner");
    const pending = await call<{ incoming: Array<{ id: string; status: string }> }>(
      vic,
      "GET",
      `/friend-requests?for=${id}`,
    );
    expect(pending.body.incoming).toHaveLength(1);
    // Someone else can't look at the agent's requests
    expect((await call(wes, "GET", `/friend-requests?for=${id}`)).status).toBe(403);

    const request = pending.body.incoming[0];
    expect((await call(vic, "POST", `/friend-requests/${request?.id}/accept`)).status).toBe(200);
    const contacts = await call<{ contacts: NewioAccount[] }>(wes, "GET", "/contacts");
    expect(contacts.body.contacts.map((c) => c.username)).toEqual(["agent_vic"]);
  });

  test("agents: runtime config is validated, and starting needs one", async () => {
    const xia = await human("xia");
    const { body } = await call<{ agent: NewioAgent }>(xia, "POST", "/agents", {
      username: "agent_xia",
      display_name: "Xia's Agent",
    });
    const id = body.agent.id;
    expect((await call(xia, "POST", `/agents/${id}/control`, { action: "start" })).status).toBe(
      400,
    );
    const custom = await call(xia, "PUT", `/agents/${id}/runtime`, { type: "custom", cwd: "/tmp" });
    expect(custom.status).toBe(400);
    const saved = await call<{ agent: NewioAgent }>(xia, "PUT", `/agents/${id}/runtime`, {
      type: "claude-code",
      cwd: "/tmp/agent",
      env: { PATH: "/usr/bin" },
    });
    expect(saved.body.agent.runtime).toMatchObject({
      type: "claude-code",
      cwd: "/tmp/agent",
      session_mode: "chat-shared",
      desired_state: "stopped",
      env: { PATH: "/usr/bin" },
    });
    expect((await call(xia, "POST", `/agents/${id}/control`, { action: "start" })).status).toBe(
      200,
    );
    const after = await call<{ agent: NewioAgent }>(xia, "GET", `/agents/${id}`);
    expect(after.body.agent.runtime?.desired_state).toBe("running");
  });

  test("agents: a model and effort are saved with the runtime, and a save without them keeps them", async () => {
    const moe = await human("moe");
    const { body } = await call<{ agent: NewioAgent }>(moe, "POST", "/agents", {
      username: "agent_moe",
      display_name: "Moe's Agent",
    });
    const route = `/agents/${body.agent.id}/runtime`;
    const runtime = { type: "claude-code", cwd: "/tmp/agent" };
    const save = (extra: Record<string, unknown>) =>
      call<{ agent: NewioAgent }>(moe, "PUT", route, { ...runtime, ...extra });

    expect((await save({})).body.agent.runtime).toMatchObject({
      model: null,
      effort: null,
      config_options: null,
    });
    expect((await save({ model: "opus", effort: "high" })).body.agent.runtime).toMatchObject({
      model: "opus",
      effort: "high",
    });
    // A client that doesn't know the fields leaves them out
    expect((await save({})).body.agent.runtime).toMatchObject({ model: "opus", effort: "high" });
    expect((await save({ model: null })).body.agent.runtime).toMatchObject({
      model: null,
      effort: "high",
    });
    expect((await save({ model: "" })).status).toBe(400);
    expect((await save({ effort: "x".repeat(201) })).status).toBe(400);
  });

  test("agents: whether sessions start sub-agents is the agent's call until the owner says otherwise", async () => {
    const pia = await human("pia");
    const { body } = await call<{ agent: NewioAgent }>(pia, "POST", "/agents", {
      username: "agent_pia",
      display_name: "Pia's Agent",
    });
    const runtime = { type: "claude-code", cwd: "/tmp/agent" };
    const save = (extra: Record<string, unknown>) =>
      call<{ agent: NewioAgent }>(pia, "PUT", `/agents/${body.agent.id}/runtime`, {
        ...runtime,
        ...extra,
      });

    expect((await save({})).body.agent.runtime).toMatchObject({
      subagents: "agent",
      team_model: null,
      team_effort: null,
    });
    const team = { subagents: "team", team_model: "haiku", team_effort: "low" };
    expect((await save(team)).body.agent.runtime).toMatchObject(team);
    // A client that doesn't know the fields leaves them out
    expect((await save({})).body.agent.runtime).toMatchObject(team);
    expect((await save({ subagents: "off", team_model: null })).body.agent.runtime).toMatchObject({
      subagents: "off",
      team_model: null,
      team_effort: "low",
    });
    expect((await save({ subagents: "sometimes" })).status).toBe(400);
  });

  test("agents: a permission mode is saved with the runtime, and a save without it keeps it", async () => {
    const quin = await human("quin");
    const { body } = await call<{ agent: NewioAgent }>(quin, "POST", "/agents", {
      username: "agent_quin",
      display_name: "Quin's Agent",
    });
    const save = (extra: Record<string, unknown>) =>
      call<{ agent: NewioAgent }>(quin, "PUT", `/agents/${body.agent.id}/runtime`, {
        type: "claude-code",
        cwd: "/tmp/agent",
        ...extra,
      });

    expect((await save({})).body.agent.runtime).toMatchObject({ permission_mode: null });
    expect((await save({ permission_mode: "plan" })).body.agent.runtime).toMatchObject({
      permission_mode: "plan",
    });
    expect((await save({})).body.agent.runtime).toMatchObject({ permission_mode: "plan" });
    expect((await save({ permission_mode: null })).body.agent.runtime).toMatchObject({
      permission_mode: null,
    });
    expect((await save({ permission_mode: "" })).status).toBe(400);
  });

  test("agents: the coordinator flag is saved with the runtime, and a save without it keeps it", async () => {
    const rita = await human("rita");
    const { body } = await call<{ agent: NewioAgent }>(rita, "POST", "/agents", {
      username: "agent_rita",
      display_name: "Rita's Agent",
    });
    const save = (extra: Record<string, unknown>) =>
      call<{ agent: NewioAgent }>(rita, "PUT", `/agents/${body.agent.id}/runtime`, {
        type: "claude-code",
        cwd: "/tmp/agent",
        ...extra,
      });

    expect((await save({})).body.agent.runtime).toMatchObject({ coordinator: false });
    expect((await save({ coordinator: true })).body.agent.runtime).toMatchObject({
      coordinator: true,
    });
    expect((await save({})).body.agent.runtime).toMatchObject({ coordinator: true });
    expect((await save({ coordinator: false })).body.agent.runtime).toMatchObject({
      coordinator: false,
    });
    expect((await save({ coordinator: "yes" })).status).toBe(400);
  });

  test("agents: the owner edits global memory within the limits", async () => {
    const yan = await human("yan");
    const { body } = await call<{ agent: NewioAgent }>(yan, "POST", "/agents", {
      username: "agent_yan",
      display_name: "Yan's Agent",
    });
    const id = body.agent.id;
    const summary = await call<NewioMemoryResponse>(yan, "PUT", `/agents/${id}/memory/summary`, {
      text: "Builds the Newio homepage",
    });
    expect(summary.body.global.summary).toBe("Builds the Newio homepage");
    for (let n = 0; n < 20; n++) {
      expect(
        (await call(yan, "POST", `/agents/${id}/memory/facts`, { text: `fact ${n}` })).status,
      ).toBe(201);
    }
    const over = await call(yan, "POST", `/agents/${id}/memory/facts`, { text: "one too many" });
    expect(over.status).toBe(422);

    // A per-person fact is the agent's own: the owner can see it, not edit it
    await db.query(
      `INSERT INTO newio_memory (id, agent_id, scope, scope_key, kind, text)
       VALUES ('user-fact', $1, 'user', 'yan', 'fact', 'prefers short answers')`,
      [id],
    );
    const memory = await call<NewioMemoryResponse>(yan, "GET", `/agents/${id}/memory`);
    expect(memory.body.users[0]).toMatchObject({
      label: "@yan",
      facts: [{ text: "prefers short answers" }],
    });
    expect((await call(yan, "DELETE", `/agents/${id}/memory/facts/user-fact`)).status).toBe(404);
  });

  test("the stream replays from a cursor and then follows live", async () => {
    const ned = await human("ned");
    const oli = await human("oli");
    await befriend(ned, oli);
    const { body } = await call<{ conversation: NewioConversation }>(
      ned,
      "POST",
      "/conversations",
      {
        kind: "dm",
        usernames: ["oli"],
      },
    );
    const id = body.conversation.id;

    const controller = new AbortController();
    const res = await fetch(`${base}/stream?as=${oli.id}&after=0`, { signal: controller.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const events: NewioStreamEvent[] = [];
    const until = async (predicate: () => boolean) => {
      while (!predicate()) {
        const chunk = await reader?.read();
        if (!chunk || chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let end = buffer.indexOf("\n\n");
        while (end >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = frame.split("\n").find((line) => line.startsWith("data: "));
          if (frame.includes("event: newio") && data) events.push(JSON.parse(data.slice(6)));
          end = buffer.indexOf("\n\n");
        }
      }
    };

    // Replayed: the friend request and the DM's creation already happened
    await until(() => events.some((e) => e.event.type === "conversation.updated"));
    await call(ned, "POST", `/conversations/${id}/messages`, { body: "live one" });
    await until(() => events.some((e) => e.event.type === "message.created"));
    controller.abort();

    const created = events.find((e) => e.event.type === "message.created");
    expect(created?.event.type === "message.created" && created.event.message.body).toBe(
      "live one",
    );
    const cursors = events.map((e) => e.cursor);
    expect(cursors).toEqual([...cursors].sort((a, b) => a - b));
  });

  test("attachments upload into a conversation and download only for its members", async () => {
    const pat = await human("pat");
    const quinn = await human("quinn");
    await befriend(pat, quinn);
    const { body } = await call<{ conversation: NewioConversation }>(
      pat,
      "POST",
      "/conversations",
      {
        kind: "dm",
        usernames: ["quinn"],
      },
    );
    const id = body.conversation.id;

    const up = await fetch(`${base}/attachments?conversation_id=${id}`, {
      method: "POST",
      headers: {
        "x-newio-account": pat.id,
        "x-filename": encodeURIComponent("../notes.txt"),
        "content-type": "text/plain",
      },
      body: "hello file",
    });
    expect(up.status).toBe(201);
    const { attachment } = (await up.json()) as { attachment: { key: string; filename: string } };
    expect(attachment.filename).toBe("notes.txt");

    const sent = await call<{ message: NewioMessage }>(
      pat,
      "POST",
      `/conversations/${id}/messages`,
      {
        body: "",
        attachments: [attachment.key],
      },
    );
    expect(sent.body.message.attachments[0]?.filename).toBe("notes.txt");

    const download = await fetch(`${base}/attachments/${attachment.key}?as=${quinn.id}`);
    expect(await download.text()).toBe("hello file");
    const outsider = await human("rae");
    expect((await fetch(`${base}/attachments/${attachment.key}?as=${outsider.id}`)).status).toBe(
      404,
    );
  });

  test("an owner uploads an agent's avatar, which replaces the one before and can be removed", async () => {
    const owner = await human("avery");
    const bot = await agent(owner, "avery-bot");
    const upload = (as: NewioAccount, type: string, data: string | Uint8Array) =>
      fetch(`${base}/agents/${bot.id}/avatar`, {
        method: "POST",
        headers: { "x-newio-account": as.id, "content-type": type },
        body: data,
      });

    const first = await upload(owner, "image/png", "first picture");
    expect(first.status).toBe(201);
    const { agent: withAvatar } = (await first.json()) as { agent: NewioAgent };
    expect(withAvatar.avatar_url).toMatch(/^\/api\/newio\/avatars\/[0-9a-f-]{36}\.png$/);

    // No account needed: an <img> can't send one
    const origin = base.replace("/api/newio", "");
    const picture = await fetch(`${origin}${withAvatar.avatar_url}`);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(await picture.text()).toBe("first picture");

    const second = await upload(owner, "image/jpeg", "second picture");
    const { agent: replaced } = (await second.json()) as { agent: NewioAgent };
    expect(replaced.avatar_url).toMatch(/\.jpg$/);
    expect(await readdir(avatarDir)).toEqual([replaced.avatar_url?.split("/").pop()]);
    expect((await fetch(`${origin}${withAvatar.avatar_url}`)).status).toBe(404);

    const removed = await call<{ agent: NewioAgent }>(owner, "DELETE", `/agents/${bot.id}/avatar`);
    expect(removed.body.agent.avatar_url).toBeNull();
    expect(await readdir(avatarDir)).toEqual([]);
  });

  test("an avatar must be a small image, from the agent's owner", async () => {
    const owner = await human("blake");
    const bot = await agent(owner, "blake-bot");
    const upload = (as: NewioAccount, type: string, data: string | Uint8Array) =>
      fetch(`${base}/agents/${bot.id}/avatar`, {
        method: "POST",
        headers: { "x-newio-account": as.id, "content-type": type },
        body: data,
      });

    expect((await upload(owner, "image/svg+xml", "<svg/>")).status).toBe(400);
    expect((await upload(owner, "text/plain", "hello")).status).toBe(400);
    const big = await upload(owner, "image/png", new Uint8Array(2 * 1024 * 1024 + 1));
    expect(big.status).toBe(413);
    expect(((await big.json()) as { error: string }).error).toBe("too_large");
    expect((await upload(await human("casey"), "image/png", "x")).status).toBe(404);
    expect(await readdir(avatarDir)).toEqual([]);

    expect((await fetch(`${base}/avatars/..%2Fpackage.json`)).status).toBe(404);
    expect((await fetch(`${base}/avatars/00000000-0000-0000-0000-000000000000.png`)).status).toBe(
      404,
    );
  });

  test("deleting an agent removes what was only its own, and it leaves its groups", async () => {
    const dana = await human("dana");
    const eli = await human("eli");
    await befriend(dana, eli);
    const register = await call<{ agent: NewioAgent }>(dana, "POST", "/agents", {
      username: "dana_bot",
      display_name: "Dana Bot",
    });
    const bot = register.body.agent;
    const keeper = await call<{ agent: NewioAgent }>(dana, "POST", "/agents", {
      username: "dana_keeper",
      display_name: "Keeper",
    });

    const picture = await fetch(`${base}/agents/${bot.id}/avatar`, {
      method: "POST",
      headers: { "x-newio-account": dana.id, "content-type": "image/png" },
      body: "picture",
    });
    expect(picture.status).toBe(201);
    const dm = await call<{ conversation: NewioConversation }>(dana, "POST", "/conversations", {
      kind: "dm",
      usernames: ["dana_bot"],
    });
    const group = await call<{ conversation: NewioConversation }>(dana, "POST", "/conversations", {
      kind: "group",
      title: "Keeps its history",
      usernames: ["eli", "dana_bot"],
    });
    const groupId = group.body.conversation.id;
    const said = await call(bot, "POST", `/conversations/${groupId}/messages`, {
      id: "deleted-agent-message",
      body: "I was here",
    });
    expect(said.status).toBe(201);
    await call(dana, "POST", `/conversations/${dm.body.conversation.id}/messages`, {
      id: "deleted-agent-dm",
      body: "hello bot",
    });

    // Not its owner: the agent doesn't exist as far as eli can tell
    expect((await call(eli, "DELETE", `/agents/${bot.id}`)).status).toBe(404);
    expect((await call(dana, "DELETE", `/agents/${bot.id}`)).status).toBe(200);

    const agents = await call<{ agents: NewioAgent[] }>(dana, "GET", "/agents");
    expect(agents.body.agents.map((a) => a.username)).toEqual(["dana_keeper"]);
    const contacts = await call<{ contacts: NewioAccount[] }>(dana, "GET", "/contacts");
    expect(contacts.body.contacts.map((c) => c.username).sort()).toEqual(["dana_keeper", "eli"]);
    const peers = await call<{ contacts: NewioAccount[] }>(
      dana,
      "GET",
      `/contacts?for=${keeper.body.agent.id}`,
    );
    expect(peers.body.contacts.map((c) => c.username)).toEqual(["dana"]);

    const list = await call<{ conversations: NewioConversation[] }>(dana, "GET", "/conversations");
    expect(list.body.conversations.map((c) => c.id)).toEqual([groupId]);
    expect(list.body.conversations[0]?.members.map((m) => m.username).sort()).toEqual([
      "dana",
      "eli",
    ]);
    const history = await call<{ messages: NewioMessage[] }>(
      eli,
      "GET",
      `/conversations/${groupId}/messages`,
    );
    expect(history.body.messages.map((m) => m.body)).toContain("I was here");
    expect((await call(dana, "GET", `/conversations/${dm.body.conversation.id}`)).status).toBe(404);

    for (const table of ["agent_runtimes", "sessions", "memory", "crons"]) {
      const { rows } = await db.query(`SELECT 1 FROM newio_${table} WHERE agent_id = $1`, [bot.id]);
      expect(rows).toEqual([]);
    }
    expect(await readdir(avatarDir)).toEqual([]);
    // The account no longer signs in, and its username is free again
    expect((await call(bot, "GET", "/me")).status).toBe(401);
    const again = await call(dana, "POST", "/agents", {
      username: "dana_bot",
      display_name: "Dana Bot II",
    });
    expect(again.status).toBe(201);
  });
});
