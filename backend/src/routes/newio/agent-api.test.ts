import { mkdtemp, rm } from "node:fs/promises";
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
  NewioMessage,
} from "../../newio/contract.ts";

const DAEMON = "test-daemon-token";

describe.skipIf(!DATABASE_URL)(
  "Newio connector and agent tools (needs OBSERVABILITY_DATABASE_URL)",
  () => {
    let db: Db;
    let drop: () => Promise<void>;
    let server: Server;
    let base: string;
    let mediaDir: string;

    beforeAll(async () => {
      ({ db, drop } = await createTestSchema());
      await migrate(db);
      mediaDir = await mkdtemp(path.join(os.tmpdir(), "newio-media-"));
      server = createApp(db, { newio: { mediaDir, daemonToken: DAEMON } }).listen(0, "127.0.0.1");
      await new Promise((resolve) => server.once("listening", resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/newio`;
    });

    afterAll(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await drop();
      await rm(mediaDir, { recursive: true, force: true });
    });

    type Auth =
      | { account: NewioAccount }
      | { daemon: true }
      | { token: string; session: string }
      | null;

    async function call<T = Record<string, unknown>>(
      auth: Auth,
      method: string,
      route: string,
      body?: unknown,
    ): Promise<{ status: number; body: T }> {
      const headers: Record<string, string> = {};
      if (auth && "account" in auth) headers["x-newio-account"] = auth.account.id;
      if (auth && "daemon" in auth) headers.authorization = `Bearer ${DAEMON}`;
      if (auth && "token" in auth) {
        headers.authorization = `Bearer ${auth.token}`;
        headers["x-newio-session"] = auth.session;
      }
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await fetch(`${base}${route}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: (await res.json()) as T };
    }

    const daemon = { daemon: true } as const;
    const as = (account: NewioAccount) => ({ account });

    async function human(username: string): Promise<NewioAccount> {
      const res = await call<{ account: NewioAccount }>(null, "POST", "/accounts", {
        username,
        display_name: username,
      });
      return res.body.account;
    }

    /** A human with one agent that has a runtime, plus that agent's MCP token */
    async function setup(
      prefix: string,
      mode: "chat-shared" | "isolated" | "shared" = "chat-shared",
    ) {
      const owner = await human(`${prefix}_owner`);
      const { body } = await call<{ agent: NewioAgent }>(as(owner), "POST", "/agents", {
        username: `${prefix}_agent`,
        display_name: `${prefix} agent`,
      });
      const agent = body.agent;
      await call(as(owner), "PUT", `/agents/${agent.id}/runtime`, {
        type: "claude-code",
        cwd: "/tmp",
        session_mode: mode,
      });
      const minted = await call<{ token: string }>(
        daemon,
        "POST",
        `/daemon/agents/${agent.id}/token`,
      );
      const tool = (session: string) => ({ token: minted.body.token, session });
      const dm = await call<{ conversation_id: string }>(
        daemon,
        "POST",
        `/daemon/agents/${agent.id}/owner-dm`,
      );
      return { owner, agent, tool, dmId: dm.body.conversation_id };
    }

    test("the daemon API needs the daemon token", async () => {
      expect((await call(null, "GET", "/daemon/agents")).status).toBe(401);
      const someone = await human("nosy");
      expect((await call(as(someone), "GET", "/daemon/agents")).status).toBe(401);
      expect((await call(daemon, "GET", "/daemon/agents")).status).toBe(200);
    });

    test("the daemon sees agents with a runtime, and reports their state to the owner", async () => {
      const { owner, agent } = await setup("rep");
      const list = await call<{ agents: NewioAgent[] }>(daemon, "GET", "/daemon/agents");
      expect(list.body.agents.map((a) => a.id)).toContain(agent.id);
      await call(daemon, "PATCH", `/daemon/agents/${agent.id}/runtime`, {
        status: "running",
        agent_info: {
          protocol: "acp",
          vendor: "@agentclientprotocol/claude-agent-acp",
          version: "0.41.0",
        },
      });
      const seen = await call<{ agent: NewioAgent }>(as(owner), "GET", `/agents/${agent.id}`);
      expect(seen.body.agent.runtime).toMatchObject({
        status: "running",
        agent_info: { vendor: "@agentclientprotocol/claude-agent-acp" },
      });
    });

    test("the daemon reports what an agent's program offers, until the program changes", async () => {
      const { owner, agent } = await setup("opts");
      const options = {
        models: [{ value: "opus", name: "Opus" }],
        efforts: { opus: [{ value: "high", name: "High" }] },
      };
      const runtime = async () =>
        (await call<{ agent: NewioAgent }>(as(owner), "GET", `/agents/${agent.id}`)).body.agent
          .runtime;
      await call(daemon, "PATCH", `/daemon/agents/${agent.id}/runtime`, {
        status: "running",
        config_options: options,
      });
      // A state report without them leaves them alone
      await call(daemon, "PATCH", `/daemon/agents/${agent.id}/runtime`, { status: "running" });
      expect((await runtime())?.config_options).toEqual(options);

      const save = { type: "claude-code", cwd: "/tmp", model: "opus" };
      await call(as(owner), "PUT", `/agents/${agent.id}/runtime`, save);
      expect((await runtime())?.config_options).toEqual(options);
      await call(as(owner), "PUT", `/agents/${agent.id}/runtime`, { ...save, type: "codex" });
      expect(await runtime()).toMatchObject({ type: "codex", config_options: null });
    });

    test("a session's picked model is kept apart from the one it runs on, and the agent's model replaces it", async () => {
      const { owner, agent } = await setup("pick");
      const other = await setup("pick2");
      const put = (id: string, body: Record<string, unknown>) =>
        call(daemon, "PUT", `/daemon/agents/${id}/sessions/hub`, { kind: "hub", ...body });
      const row = async (id: string) =>
        (
          await call<{ sessions: Array<Record<string, unknown>> }>(
            daemon,
            "GET",
            `/daemon/agents/${id}/sessions`,
          )
        ).body.sessions[0];
      const save = (extra: Record<string, unknown>) =>
        call(as(owner), "PUT", `/agents/${agent.id}/runtime`, {
          type: "claude-code",
          cwd: "/tmp",
          ...extra,
        });

      await put(agent.id, { acp_session_id: "s1", model: "sonnet", pick_model: "opus" });
      await put(other.agent.id, { acp_session_id: "s2", pick_model: "opus" });
      // A turn's save doesn't carry the pick, and leaves it alone
      await put(agent.id, { acp_session_id: "s1", model: "haiku" });
      expect(await row(agent.id)).toMatchObject({ model: "haiku", pick_model: "opus" });

      await save({ effort: "high" });
      expect(await row(agent.id)).toMatchObject({ pick_model: "opus" });
      await save({ model: "sonnet" });
      expect(await row(agent.id)).toMatchObject({ model: "haiku", pick_model: null });
      expect(await row(other.agent.id)).toMatchObject({ pick_model: "opus" });

      await put(other.agent.id, { acp_session_id: "s2", pick_model: null });
      expect(await row(other.agent.id)).toMatchObject({ pick_model: null });
    });

    test("a session remembers the folder it was opened in", async () => {
      const { agent } = await setup("scwd");
      const put = (body: Record<string, unknown>) =>
        call(daemon, "PUT", `/daemon/agents/${agent.id}/sessions/grp%3Ag1`, {
          kind: "spoke",
          ...body,
        });
      const row = async () =>
        (
          await call<{ sessions: Array<Record<string, unknown>> }>(
            daemon,
            "GET",
            `/daemon/agents/${agent.id}/sessions`,
          )
        ).body.sessions[0];

      await put({ acp_session_id: "s1", cwd: "/srv/app" });
      expect(await row()).toMatchObject({ route_key: "grp:g1", cwd: "/srv/app" });
      // A save without it (an older connector) keeps it; a new folder replaces it
      await put({ acp_session_id: "s1", model: "opus" });
      expect(await row()).toMatchObject({ cwd: "/srv/app" });
      await put({ acp_session_id: "s2", cwd: "/srv/other" });
      expect(await row()).toMatchObject({ acp_session_id: "s2", cwd: "/srv/other" });
    });

    test("a session's picked mode is kept apart from the one it is in, and the agent's mode replaces it", async () => {
      const { owner, agent } = await setup("pmode");
      const other = await setup("pmode2");
      const put = (id: string, body: Record<string, unknown>) =>
        call(daemon, "PUT", `/daemon/agents/${id}/sessions/hub`, { kind: "hub", ...body });
      const row = async (id: string) =>
        (
          await call<{ sessions: Array<Record<string, unknown>> }>(
            daemon,
            "GET",
            `/daemon/agents/${id}/sessions`,
          )
        ).body.sessions[0];
      const save = (extra: Record<string, unknown>) =>
        call(as(owner), "PUT", `/agents/${agent.id}/runtime`, {
          type: "claude-code",
          cwd: "/tmp",
          ...extra,
        });

      await put(agent.id, { mode: "default", pick_mode: "plan", pick_model: "opus" });
      await put(other.agent.id, { pick_mode: "plan" });
      // A turn's save carries neither pick, and leaves both alone
      await put(agent.id, { mode: "acceptEdits" });
      expect(await row(agent.id)).toMatchObject({
        mode: "acceptEdits",
        pick_mode: "plan",
        pick_model: "opus",
      });

      // The agent's model is another matter: mode picks stay
      await save({ model: "sonnet" });
      expect(await row(agent.id)).toMatchObject({ pick_mode: "plan", pick_model: null });
      await save({ model: "sonnet", permission_mode: "default" });
      expect(await row(agent.id)).toMatchObject({ mode: "acceptEdits", pick_mode: null });
      expect(await row(other.agent.id)).toMatchObject({ pick_mode: "plan" });

      await put(other.agent.id, { pick_mode: null });
      expect(await row(other.agent.id)).toMatchObject({ pick_mode: null });
    });

    test("the daemon reports the permission modes a program offers with its models", async () => {
      const { owner, agent } = await setup("modes");
      const options = {
        models: [{ value: "opus", name: "Opus" }],
        efforts: {},
        modes: [
          { value: "default", name: "Manual" },
          { value: "plan", name: "Plan" },
        ],
      };
      await call(daemon, "PATCH", `/daemon/agents/${agent.id}/runtime`, {
        status: "running",
        config_options: options,
      });
      const seen = await call<{ agent: NewioAgent }>(as(owner), "GET", `/agents/${agent.id}`);
      expect(seen.body.agent.runtime?.config_options).toEqual(options);
    });

    test("an agent token only works until a new one is minted", async () => {
      const { agent, tool } = await setup("tok");
      const old = tool("hub");
      expect((await call(old, "GET", "/agent/tools")).status).toBe(200);
      await call(daemon, "POST", `/daemon/agents/${agent.id}/token`);
      expect((await call(old, "GET", "/agent/tools")).status).toBe(401);
    });

    test("tools follow the session: spokes can't create conversations or post elsewhere", async () => {
      const { owner, agent, tool, dmId } = await setup("ses");
      const names = async (session: string) =>
        (
          await call<{ tools: Array<{ name: string }> }>(tool(session), "GET", "/agent/tools")
        ).body.tools.map((t) => t.name);
      expect(await names("hub")).toContain("create_work_session");
      expect(await names("ws:x")).not.toContain("create_dm");
      expect(await names("cron:x")).not.toContain("send_message");

      // The hub owns the DM with the owner: it may post there
      const sent = await call<{ result: { messageId: string } }>(
        tool("hub"),
        "POST",
        "/agent/tools/send_message",
        {
          arguments: { conversationId: dmId, text: "Hi! I'm online." },
        },
      );
      expect(sent.status).toBe(200);

      // A Work Session spoke may post only into its own Work Session
      const ws = await call<{ result: { conversationId: string } }>(
        tool("hub"),
        "POST",
        "/agent/tools/create_work_session",
        { arguments: { title: "#544", usernames: [] } },
      );
      const wsId = ws.body.result.conversationId;
      const intoDm = await call(tool(`ws:${wsId}`), "POST", "/agent/tools/send_message", {
        arguments: { conversationId: dmId, text: "nope" },
      });
      expect(intoDm.status).toBe(403);
      const intoOwn = await call(tool(`ws:${wsId}`), "POST", "/agent/tools/send_message", {
        arguments: { text: "On it." },
      });
      expect(intoOwn.status).toBe(200);
      // ...and the hub may not post into the Work Session
      const hubIntoWs = await call(tool("hub"), "POST", "/agent/tools/send_message", {
        arguments: { conversationId: wsId, text: "nope" },
      });
      expect(hubIntoWs.status).toBe(403);

      const conversation = await call<{ conversation: NewioConversation }>(
        as(owner),
        "GET",
        `/conversations/${wsId}`,
      );
      expect(conversation.body.conversation.kind).toBe("work_session");
      expect(conversation.body.conversation.members.map((m) => m.id).sort()).toEqual(
        [owner.id, agent.id].sort(),
      );
    });

    test("an agent's group takes humans it knows, and no other agent", async () => {
      const { owner, agent, tool } = await setup("grp");
      const friend = await human("grp_friend");
      await db.query(
        "INSERT INTO newio_contacts (account_id, contact_id) VALUES ($1, $2), ($2, $1)",
        [agent.id, friend.id],
      );
      const peer = await call<{ agent: NewioAgent }>(as(owner), "POST", "/agents", {
        username: "grp_peer",
        display_name: "grp peer",
      });
      const group = (usernames: string[]) =>
        call<{ result: { conversationId: string } }>(
          tool("hub"),
          "POST",
          "/agent/tools/create_group",
          { arguments: { title: "Launch", usernames } },
        );

      const created = await group([friend.username]);
      expect(created.status).toBe(200);
      const groupId = created.body.result.conversationId;
      const seen = await call<{ conversation: NewioConversation }>(
        as(friend),
        "GET",
        `/conversations/${groupId}`,
      );
      expect(seen.body.conversation.kind).toBe("group");
      expect(seen.body.conversation.members.find((m) => m.id === agent.id)?.role).toBe("admin");

      expect((await group([peer.body.agent.username])).status).toBe(403);
      const added = await call(tool("hub"), "POST", "/agent/tools/add_members", {
        arguments: { conversationId: groupId, usernames: [peer.body.agent.username] },
      });
      expect(added.status).toBe(403);
    });

    test("a coordinator's group takes its owner's other agents, while the flag is on", async () => {
      const { owner, agent, tool } = await setup("crd");
      const agentOf = async (who: NewioAccount, username: string) =>
        (
          await call<{ agent: NewioAgent }>(as(who), "POST", "/agents", {
            username,
            display_name: username,
          })
        ).body.agent;
      const peer = await agentOf(owner, "crd_peer");
      const second = await agentOf(owner, "crd_second");
      const stranger = await agentOf(await human("crd_other"), "crd_stranger");
      const coordinator = (on: boolean) =>
        call(as(owner), "PUT", `/agents/${agent.id}/runtime`, {
          type: "claude-code",
          cwd: "/tmp",
          coordinator: on,
        });
      const group = (usernames: string[]) =>
        call<{ result: { conversationId: string } }>(
          tool("hub"),
          "POST",
          "/agent/tools/create_group",
          { arguments: { title: "Crew", usernames } },
        );
      const add = (conversationId: string, username: string) =>
        call(tool("hub"), "POST", "/agent/tools/add_members", {
          arguments: { conversationId, usernames: [username] },
        });
      const described = async () =>
        (
          await call<{ tools: Array<{ name: string; description: string }> }>(
            tool("hub"),
            "GET",
            "/agent/tools",
          )
        ).body.tools.find((t) => t.name === "create_group")?.description;

      expect(await described()).toContain("only add humans");
      await coordinator(true);
      expect(await described()).toContain("your owner's other agents");

      const created = await group([peer.username]);
      expect(created.status).toBe(200);
      const groupId = created.body.result.conversationId;
      expect((await add(groupId, second.username)).status).toBe(200);
      expect((await add(groupId, stranger.username)).status).toBe(403);
      expect((await group([stranger.username])).status).toBe(403);

      const { rows } = await db.query(
        "SELECT account_id, role, notify FROM newio_members WHERE conversation_id = $1",
        [groupId],
      );
      expect(rows).toHaveLength(3);
      expect(rows).toContainEqual({ account_id: agent.id, role: "admin", notify: "mentions" });
      expect(rows).toContainEqual({ account_id: peer.id, role: "member", notify: "mentions" });
      expect(rows).toContainEqual({ account_id: second.id, role: "member", notify: "mentions" });

      // Taken back, it is refused from the next call on
      await coordinator(false);
      expect((await group([peer.username])).status).toBe(403);
    });

    test("share_context goes hub-and-spoke, as an event for the connector", async () => {
      const { agent, tool } = await setup("shr");
      const ws = await call<{ result: { conversationId: string } }>(
        tool("hub"),
        "POST",
        "/agent/tools/create_work_session",
        { arguments: { title: "brief", usernames: [] } },
      );
      const wsId = ws.body.result.conversationId;
      const fromSpoke = await call<{ result: { delivered_to: string } }>(
        tool(`ws:${wsId}`),
        "POST",
        "/agent/tools/share_context",
        { arguments: { context: "Done: PR #12 is up." } },
      );
      expect(fromSpoke.body.result.delivered_to).toBe("hub");
      const { rows } = await db.query(
        "SELECT payload FROM newio_events WHERE type = 'agent.context' ORDER BY cursor DESC LIMIT 1",
      );
      expect((rows[0] as { payload: Record<string, unknown> }).payload).toMatchObject({
        agent_id: agent.id,
        route_key: "hub",
        from_route_key: `ws:${wsId}`,
        context: "Done: PR #12 is up.",
      });
    });

    test("owner-only rows and the permission round trip", async () => {
      const { owner, agent, dmId } = await setup("prm");
      const other = await human("prm_other");
      const thought = await call<{ message: NewioMessage }>(
        daemon,
        "POST",
        `/daemon/agents/${agent.id}/messages`,
        {
          conversation_id: dmId,
          kind: "thought",
          body: "thinking…",
          visible_to: owner.id,
        },
      );
      expect(thought.status).toBe(201);

      const request = await call<{ message: NewioMessage }>(
        daemon,
        "POST",
        `/daemon/agents/${agent.id}/messages`,
        {
          conversation_id: dmId,
          kind: "permission_request",
          body: "mcp__newio__list_contacts",
          visible_to: owner.id,
          meta: {
            status: "pending",
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "reject", name: "Reject", kind: "reject_once" },
            ],
          },
        },
      );
      const id = request.body.message.id;
      expect(
        (await call(as(other), "POST", `/messages/${id}/answer`, { option_id: "allow" })).status,
      ).toBe(404);
      expect(
        (await call(as(owner), "POST", `/messages/${id}/answer`, { option_id: "maybe" })).status,
      ).toBe(400);
      const answered = await call<{ message: NewioMessage }>(
        as(owner),
        "POST",
        `/messages/${id}/answer`,
        {
          option_id: "allow",
        },
      );
      expect(answered.body.message.meta).toMatchObject({ status: "answered", answer: "allow" });
      expect(
        (await call(as(owner), "POST", `/messages/${id}/answer`, { option_id: "allow" })).status,
      ).toBe(400);
    });

    test("memory tools need memory on, and keep to its limits", async () => {
      const { owner, agent, tool } = await setup("mem");
      const off = await call(tool("hub"), "POST", "/agent/tools/add_memory", {
        arguments: { text: "x" },
      });
      expect(off.status).toBe(409);
      await call(as(owner), "PATCH", `/agents/${agent.id}`, { memory_enabled: true });
      const added = await call(tool("hub"), "POST", "/agent/tools/add_memory", {
        arguments: { text: "prefers short answers", username: owner.username },
      });
      expect(added.status).toBe(200);
      const got = await call<{ result: { facts: Array<{ text: string }> } }>(
        tool("hub"),
        "POST",
        "/agent/tools/get_memory",
        { arguments: { username: owner.username } },
      );
      expect(got.body.result.facts.map((f) => f.text)).toEqual(["prefers short answers"]);
    });

    test("crons are validated and listed", async () => {
      const { tool } = await setup("crn");
      const bad = await call(tool("hub"), "POST", "/agent/tools/schedule_cron", {
        arguments: { schedule: "daily", label: "x" },
      });
      expect(bad.status).toBe(400);
      const made = await call<{ result: { id: string } }>(
        tool("hub"),
        "POST",
        "/agent/tools/schedule_cron",
        {
          arguments: { schedule: "every 30m", label: "Summarize GitHub open issues" },
        },
      );
      expect(made.status).toBe(200);
      const listed = await call<{ crons: Array<{ id: string }> }>(daemon, "GET", "/daemon/crons");
      expect(listed.body.crons.map((c) => c.id)).toContain(made.body.result.id);
    });

    test("agents go offline when the connector's stream closes", async () => {
      const { owner, agent } = await setup("off");
      const controller = new AbortController();
      const stream = await fetch(`${base}/daemon/stream`, {
        headers: { authorization: `Bearer ${DAEMON}` },
        signal: controller.signal,
      });
      expect(stream.status).toBe(200);
      await call(daemon, "PATCH", `/daemon/agents/${agent.id}/runtime`, { status: "running" });
      const status = async () =>
        (await call<{ agent: NewioAgent }>(as(owner), "GET", `/agents/${agent.id}`)).body.agent
          .runtime?.status;
      expect(await status()).toBe("running");

      controller.abort();
      const started = Date.now();
      while ((await status()) !== "stopped" && Date.now() - started < 3000) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await status()).toBe("stopped");
    });

    test("a deleted agent leaves the connector's list and its token stops working", async () => {
      const { owner, agent, tool } = await setup("del");
      const listed = async () =>
        (await call<{ agents: NewioAgent[] }>(daemon, "GET", "/daemon/agents")).body.agents.map(
          (a) => a.id,
        );
      expect(await listed()).toContain(agent.id);
      expect((await call(tool("hub"), "GET", "/agent/tools")).status).toBe(200);

      const controller = new AbortController();
      const stream = await fetch(`${base}/daemon/stream`, {
        headers: { authorization: `Bearer ${DAEMON}` },
        signal: controller.signal,
      });
      const reader = stream.body?.getReader();
      expect((await call(as(owner), "DELETE", `/agents/${agent.id}`)).status).toBe(200);

      // The event that makes the connector reconcile, and so stop the agent's process
      let seen = "";
      const started = Date.now();
      while (!seen.includes(`"account_id":"${agent.id}"`) && Date.now() - started < 3000) {
        const chunk = await reader?.read();
        if (!chunk || chunk.done) break;
        seen += new TextDecoder().decode(chunk.value);
      }
      controller.abort();
      expect(seen).toContain("account.updated");
      expect(seen).toContain(`"account_id":"${agent.id}"`);
      expect(await listed()).not.toContain(agent.id);
      expect((await call(tool("hub"), "GET", "/agent/tools")).status).toBe(401);
    });

    test("live state: the owner sees it, and members learn who is working", async () => {
      const { owner, agent, dmId } = await setup("liv");
      await call(daemon, "PUT", `/daemon/agents/${agent.id}/live`, {
        status: "running",
        session_mode: "chat-shared",
        updated_at: new Date().toISOString(),
        sessions: [
          {
            route_key: "hub",
            kind: "hub",
            conversation_id: dmId,
            status: "working",
            context: { used: 2000, size: 200000 },
            queued: 0,
            model: null,
            mode: null,
            commands: [],
            last_activity_at: new Date().toISOString(),
          },
        ],
      });
      const seen = await call<{ live: { sessions: unknown[] } }>(
        as(owner),
        "GET",
        `/agents/${agent.id}/live`,
      );
      expect(seen.body.live.sessions).toHaveLength(1);
      const working = await call<{ working: Array<{ agent_id: string; conversation_id: string }> }>(
        as(owner),
        "GET",
        "/working",
      );
      expect(working.body.working).toEqual([{ agent_id: agent.id, conversation_id: dmId }]);
    });
  },
);
