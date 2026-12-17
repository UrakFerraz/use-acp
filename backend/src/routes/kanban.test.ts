import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../app.ts";
import { migrate } from "../db/migrate.ts";
import { createTestSchema, DATABASE_URL } from "../db/test-db.ts";
import type { Db } from "../db.ts";
import type { KanbanActivity, KanbanCard } from "../kanban/contract.ts";
import { sweepStaleClaims } from "./kanban.ts";

describe.skipIf(!DATABASE_URL)("Kanban API (needs OBSERVABILITY_DATABASE_URL)", () => {
  let db: Db;
  let drop: () => Promise<void>;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    ({ db, drop } = await createTestSchema());
    await migrate(db);
    server = createApp(db).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/kanban`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await drop();
  });

  beforeEach(async () => {
    await db.query("DELETE FROM kanban_cards");
    await db.query("DELETE FROM kanban_card_activity");
    await db.query("DELETE FROM kanban_workers");
  });

  async function call<T = Record<string, unknown>>(
    method: string,
    route: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as T };
  }

  async function create(fields: Partial<KanbanCard> = {}): Promise<KanbanCard> {
    const res = await call<{ card: KanbanCard }>("POST", "/cards", {
      title: "Add dark mode",
      folder: "/repo/a",
      ...fields,
    });
    expect(res.status).toBe(201);
    return res.body.card;
  }

  const move = (id: string, column_id: string, position?: number) =>
    call<{ card: KanbanCard; error?: string }>("POST", `/cards/${id}/move`, {
      column_id,
      position,
    });
  const claim = (worker_id = "w1") =>
    call<{ card: KanbanCard | null }>("POST", "/worker/claim", { worker_id });
  const report = (id: string, body: Record<string, unknown>) =>
    call<{ card: KanbanCard; error?: string }>("POST", `/worker/cards/${id}/state`, {
      worker_id: "w1",
      ...body,
    });

  test("creates cards last in Backlog, with defaults", async () => {
    const a = await create();
    const b = await create({ title: "Second", labels: ["ui"], due_date: "2026-12-21" });
    expect(a).toMatchObject({
      column_id: "backlog",
      run_state: "idle",
      priority: "medium",
      config_id: "claude",
      labels: [],
      due_date: null,
    });
    expect(b.position).toBeGreaterThan(a.position);
    expect(b.due_date).toBe("2026-12-21");
    const list = await call<{ cards: KanbanCard[] }>("GET", "/cards");
    expect(list.body.cards.map((c) => c.title)).toEqual(["Add dark mode", "Second"]);
  });

  test("rejects a relative folder and an unknown ADW", async () => {
    expect((await call("POST", "/cards", { title: "x", folder: "repo" })).status).toBe(400);
    expect(
      (await call("POST", "/cards", { title: "x", folder: "/r", adw_override: "nope" })).status,
    ).toBe(400);
  });

  test("the ADW override can only be set in Backlog", async () => {
    const card = await create();
    const ok = await call<{ card: KanbanCard }>("PATCH", `/cards/${card.id}`, {
      adw_override: "plan_build_test",
    });
    expect(ok.body.card.adw_override).toBe("plan_build_test");
    await move(card.id, "in_progress");
    const refused = await call("PATCH", `/cards/${card.id}`, { adw_override: "plan" });
    expect(refused).toMatchObject({ status: 409, body: { error: "override_backlog_only" } });
  });

  test("moving to In Progress requests a run, and the worker claims it", async () => {
    const card = await create();
    const moved = await move(card.id, "in_progress");
    expect(moved.body.card).toMatchObject({ column_id: "in_progress", run_state: "pending" });
    expect(moved.body.card.requested_at).not.toBeNull();

    const claimed = await claim();
    expect(claimed.body.card).toMatchObject({
      id: card.id,
      run_state: "choosing",
      claimed_by: "w1",
    });
    expect((await claim()).body.card).toBeNull();
  });

  test("a folder runs one card at a time, oldest request first", async () => {
    const first = await create({ title: "first" });
    const second = await create({ title: "second" });
    const elsewhere = await create({ title: "elsewhere", folder: "/repo/b" });
    await move(first.id, "in_progress");
    await move(second.id, "in_progress");
    await move(elsewhere.id, "in_progress");

    const claimedTitles = [(await claim()).body.card?.title, (await claim()).body.card?.title];
    expect(claimedTitles).toEqual(["first", "elsewhere"]);
    expect((await claim()).body.card).toBeNull();

    await report(first.id, { run_state: "running" });
    expect((await claim()).body.card).toBeNull();
    await report(first.id, { run_state: "succeeded" });
    expect((await claim()).body.card?.title).toBe("second");
  });

  test("success moves the card to Review; failure keeps it in In Progress for a retry", async () => {
    const ok = await create({ folder: "/repo/ok" });
    const bad = await create({ folder: "/repo/bad" });
    await move(ok.id, "in_progress");
    await move(bad.id, "in_progress");
    await claim();
    await claim();

    const done = await report(ok.id, {
      run_state: "running",
      chosen_adw: "plan_build_test",
      choice_reason: "tests exist",
      adw_run_id: "ab12cd34",
    });
    expect(done.body.card).toMatchObject({ run_state: "running", chosen_adw: "plan_build_test" });
    expect((await report(ok.id, { run_state: "succeeded" })).body.card).toMatchObject({
      column_id: "review",
      run_state: "succeeded",
    });

    const failed = await report(bad.id, { run_state: "failed", error: "chooser unreachable" });
    expect(failed.body.card).toMatchObject({ column_id: "in_progress", run_state: "failed" });

    const retried = await call<{ card: KanbanCard }>("POST", `/cards/${bad.id}/retry`);
    expect(retried.body.card).toMatchObject({
      run_state: "pending",
      error: null,
      claimed_by: null,
    });
    expect((await claim()).body.card?.id).toBe(bad.id);

    // Pick ADW: a failed card retried with an ADW keeps it, even outside Backlog
    await report(bad.id, { run_state: "failed", error: "Couldn't choose an ADW" });
    const picked = await call<{ card: KanbanCard }>("POST", `/cards/${bad.id}/retry`, {
      adw_override: "build_test",
    });
    expect(picked.body.card).toMatchObject({ run_state: "pending", adw_override: "build_test" });
    const unknown = await call("POST", `/cards/${bad.id}/retry`, { adw_override: "nope" });
    expect(unknown.status).toBe(400);
  });

  test("a launchpad card: its branch to approve, published, reverted, published again", async () => {
    const SHA = "a".repeat(40);
    const FROM = "b".repeat(40);
    const card = await create({ folder: "/repo/lp" });
    const refused = await call<{ error: string }>("POST", `/cards/${card.id}/release`);
    expect(refused).toMatchObject({ status: 409, body: { error: "no_branch" } });

    await move(card.id, "in_progress");
    await claim();
    await report(card.id, { run_state: "running", chosen_adw: "lp_change" });
    const bad = await report(card.id, { run_state: "succeeded", branch: "main" });
    expect(bad.status).toBe(400);
    const pushed = await report(card.id, { run_state: "succeeded", branch: "aos/card-1" });
    expect(pushed.body.card).toMatchObject({ column_id: "review", branch: "aos/card-1" });

    const approved = await call<{ card: KanbanCard }>("POST", `/cards/${card.id}/release`);
    expect(approved.body.card).toMatchObject({
      column_id: "in_progress",
      run_state: "pending",
      run_adw: "lp_release",
    });
    expect((await claim()).body.card?.id).toBe(card.id);
    await report(card.id, { run_state: "running", chosen_adw: "lp_release" });
    const live = await report(card.id, {
      run_state: "succeeded",
      released: { sha: SHA, from: FROM, base: FROM, url: "https://lp.example" },
    });
    expect(live.body.card).toMatchObject({
      column_id: "done",
      release_sha: SHA,
      release_from: FROM,
      release_base: FROM,
      release_url: "https://lp.example",
      reverted_at: null,
      run_adw: null,
    });
    expect(live.body.card.released_at).toBeTruthy();
    expect((await call("POST", `/cards/${card.id}/release`)).status).toBe(409);

    const revert = await call<{ card: KanbanCard }>("POST", `/cards/${card.id}/revert`);
    expect(revert.body.card).toMatchObject({ run_adw: "lp_revert", column_id: "in_progress" });
    await claim();
    await report(card.id, { run_state: "running", chosen_adw: "lp_revert" });
    const undone = await report(card.id, {
      run_state: "succeeded",
      reverted: { from: SHA, to: FROM },
    });
    expect(undone.body.card).toMatchObject({ column_id: "review", release_sha: SHA });
    expect(undone.body.card.reverted_at).toBeTruthy();
    expect((await call("POST", `/cards/${card.id}/revert`)).status).toBe(409);
    expect((await call("POST", `/cards/${card.id}/release`)).status).toBe(200);
  });

  test("moving a running card out asks the worker to cancel", async () => {
    const card = await create();
    await move(card.id, "in_progress");
    await claim();
    await report(card.id, { run_state: "running" });

    expect((await move(card.id, "backlog")).body.card).toMatchObject({
      column_id: "backlog",
      run_state: "cancelling",
    });
    const cancels = await call<{ cards: KanbanCard[] }>("GET", "/worker/cancels?worker_id=w1");
    expect(cancels.body.cards.map((c) => c.id)).toEqual([card.id]);
    expect((await move(card.id, "in_progress")).body).toMatchObject({ error: "still_cancelling" });

    await report(card.id, { run_state: "cancelled" });
    expect(
      (await call<{ cards: KanbanCard[] }>("GET", "/worker/cancels?worker_id=w1")).body.cards,
    ).toEqual([]);
    expect((await move(card.id, "in_progress")).body.card.run_state).toBe("pending");
  });

  test("a pending card moved back out is simply withdrawn", async () => {
    const card = await create();
    await move(card.id, "in_progress");
    expect((await move(card.id, "backlog")).body.card.run_state).toBe("idle");
    expect((await claim()).body.card).toBeNull();
  });

  test("queued waits for its retry time and keeps its place in the folder queue", async () => {
    const first = await create({ title: "first" });
    const second = await create({ title: "second" });
    await move(first.id, "in_progress");
    await move(second.id, "in_progress");
    await claim();
    const queued = await report(first.id, { run_state: "queued", retry_after_ms: 60_000 });
    expect(queued.body.card).toMatchObject({ run_state: "queued", claimed_by: null });
    // the second card waits behind the first, even though the first can't be claimed yet
    expect((await claim()).body.card).toBeNull();

    await db.query("UPDATE kanban_cards SET retry_at = now() - interval '1 second' WHERE id = $1", [
      first.id,
    ]);
    expect((await claim()).body.card?.id).toBe(first.id);
  });

  test("only the claiming worker may report, and held cards are listed for recovery", async () => {
    const card = await create();
    await move(card.id, "in_progress");
    await claim("w1");
    const wrong = await call("POST", `/worker/cards/${card.id}/state`, {
      worker_id: "w2",
      run_state: "running",
    });
    expect(wrong).toMatchObject({ status: 409, body: { error: "not_claimed" } });
    const held = await call<{ cards: KanbanCard[] }>("GET", "/worker/held?worker_id=w1");
    expect(held.body.cards.map((c) => c.id)).toEqual([card.id]);
  });

  test("a held card can't be deleted; others can", async () => {
    const card = await create();
    await move(card.id, "in_progress");
    await claim();
    expect(await call("DELETE", `/cards/${card.id}`)).toMatchObject({
      status: 409,
      body: { error: "run_active" },
    });
    await report(card.id, { run_state: "failed", error: "x" });
    expect((await call("DELETE", `/cards/${card.id}`)).status).toBe(200);
    expect((await call("GET", `/cards/${card.id}`)).status).toBe(404);
  });

  test("reorders inside a column with an explicit position", async () => {
    const a = await create({ title: "a" });
    const b = await create({ title: "b" });
    await move(b.id, "backlog", a.position - 1);
    const list = await call<{ cards: KanbanCard[] }>("GET", "/cards");
    expect(list.body.cards.map((c) => c.title)).toEqual(["b", "a"]);
  });

  test("records an activity timeline", async () => {
    const card = await create();
    await call("PATCH", `/cards/${card.id}`, { priority: "high" });
    await move(card.id, "in_progress");
    await claim();
    await report(card.id, { run_state: "running", chosen_adw: "plan", choice_reason: "spec only" });
    const res = await call<{ activity: KanbanActivity[] }>("GET", `/cards/${card.id}/activity`);
    expect(res.body.activity.map((a) => a.text)).toEqual([
      "created in Backlog",
      "edited priority",
      "moved from Backlog to In Progress",
      "run requested",
      "claimed by w1",
      "ADW plan: spec only",
      "run started",
    ]);
  });

  test("a worker's calls are its heartbeat; the sweep ends the cards of a silent one", async () => {
    // w1 runs one card and is cancelling another; w2 runs a third and keeps calling
    const running = await create({ folder: "/repo/run" });
    const cancelling = await create({ folder: "/repo/cancel" });
    const alive = await create({ folder: "/repo/alive" });
    for (const card of [running, cancelling]) {
      await move(card.id, "in_progress");
      expect((await claim("w1")).body.card?.id).toBe(card.id);
    }
    await report(running.id, { run_state: "running", adw_run_id: "r1" });
    await report(cancelling.id, { run_state: "running", adw_run_id: "r2" });
    await move(cancelling.id, "backlog");
    await move(alive.id, "in_progress");
    expect((await claim("w2")).body.card?.id).toBe(alive.id);

    const seen = await db.query("SELECT worker_id FROM kanban_workers ORDER BY worker_id");
    expect(seen.rows.map((r) => r.worker_id)).toEqual(["w1", "w2"]);

    // nobody is stale yet
    expect(await sweepStaleClaims(db, 60_000)).toEqual([]);

    // w1 went silent two minutes ago
    await db.query(
      "UPDATE kanban_workers SET last_seen = now() - interval '2 minutes' WHERE worker_id = 'w1'",
    );
    const ended = await sweepStaleClaims(db, 60_000);
    expect(ended.map((c) => [c.id, c.run_state]).sort()).toEqual(
      [
        [running.id, "failed"],
        [cancelling.id, "cancelled"],
      ].sort(),
    );
    const failed = (await call<{ card: KanbanCard }>("GET", `/cards/${running.id}`)).body.card;
    expect(failed).toMatchObject({
      run_state: "failed",
      claimed_by: "w1",
      column_id: "in_progress",
    });
    expect(failed.error).toMatch(/w1 stopped reporting/);
    expect(failed.finished_at).not.toBeNull();
    const activity = await call<{ activity: KanbanActivity[] }>(
      "GET",
      `/cards/${running.id}/activity`,
    );
    expect(activity.body.activity.at(-1)?.text).toMatch(/run failed: .*w1 stopped reporting/);

    // w2's card is untouched, and a second sweep finds nothing
    expect(
      (await call<{ card: KanbanCard }>("GET", `/cards/${alive.id}`)).body.card.run_state,
    ).toBe("choosing");
    expect(await sweepStaleClaims(db, 60_000)).toEqual([]);

    // w1 comes back late: its report is refused, and it is alive again
    expect((await report(running.id, { run_state: "succeeded" })).status).toBe(409);
    const back = await db.query(
      "SELECT last_seen > now() - interval '5 seconds' AS fresh FROM kanban_workers WHERE worker_id = 'w1'",
    );
    expect(back.rows[0].fresh).toBe(true);
  });

  test("a card claimed by a worker with no heartbeat row counts from its claim", async () => {
    const card = await create();
    await move(card.id, "in_progress");
    await claim("w1");
    await db.query("DELETE FROM kanban_workers");
    expect(await sweepStaleClaims(db, 60_000)).toEqual([]);
    await db.query("UPDATE kanban_cards SET claimed_at = now() - interval '2 minutes'");
    const [ended] = await sweepStaleClaims(db, 60_000);
    expect(ended).toMatchObject({ id: card.id, run_state: "failed" });
    expect(ended?.error).toMatch(/never seen since it claimed/);
  });
});
