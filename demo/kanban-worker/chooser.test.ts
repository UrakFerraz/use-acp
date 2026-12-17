import { describe, expect, it } from "vitest";
import { KANBAN_ADW_IDS, type KanbanCard } from "../../backend/src/kanban/contract.ts";
import {
  AcpChooser,
  type ChooserSession,
  choiceReason,
  choosePrompt,
  FIX_JSON_PROMPT,
  parseChoice,
} from "./chooser.ts";

const ISO = "2026-11-28T12:00:00.000Z";

function card(overrides: Partial<KanbanCard> = {}): KanbanCard {
  return {
    id: "c1",
    title: "Add dark mode",
    description: "A toggle in the header that remembers the choice.",
    priority: "medium",
    due_date: null,
    labels: ["frontend"],
    folder: "/repo/a",
    column_id: "in_progress",
    position: 1,
    adw_override: null,
    config_id: "claude",
    run_state: "choosing",
    chosen_adw: null,
    choice_reason: null,
    acp_session_id: null,
    adw_run_id: null,
    error: null,
    claimed_by: "w1",
    claimed_at: ISO,
    requested_at: ISO,
    retry_at: null,
    started_at: null,
    finished_at: null,
    branch: null,
    run_adw: null,
    release_sha: null,
    release_from: null,
    release_base: null,
    release_url: null,
    released_at: null,
    reverted_at: null,
    created_at: ISO,
    updated_at: ISO,
    ...overrides,
  };
}

/** A chooser session that answers from a script and records what it was asked */
function scripted(replies: string[]) {
  const asked: string[] = [];
  let closed = false;
  let cwd = "";
  const session = (_cardId: string, folder: string): ChooserSession => {
    cwd = folder;
    return {
      ask: async (text) => {
        asked.push(text);
        const next = replies.shift();
        if (next === undefined) throw new Error("no more replies");
        return { text: next };
      },
      close: () => {
        closed = true;
      },
    };
  };
  return { session, asked, closed: () => closed, cwd: () => cwd };
}

describe("choosePrompt", () => {
  it("lists every ADW and carries the task", () => {
    const prompt = choosePrompt(card());
    for (const id of KANBAN_ADW_IDS) expect(prompt).toContain(`- ${id}: `);
    expect(prompt).toContain("Title: Add dark mode");
    expect(prompt).toContain("Labels: frontend");
    expect(prompt).toContain("A toggle in the header");
    expect(prompt).toContain('"adw"');
  });

  it("says so when there is no description", () => {
    expect(choosePrompt(card({ description: "  ", labels: [] }))).toContain("Description:\n(none)");
  });
});

describe("parseChoice", () => {
  it("reads the JSON object, fenced or bare", () => {
    expect(
      parseChoice(
        'Sure.\n```json\n{"adw":"plan_build_test","reason":"code change","confidence":"high"}\n```',
      ),
    ).toEqual({
      ok: true,
      choice: { adw: "plan_build_test", reason: "code change", confidence: "high" },
    });
    expect(parseChoice('{"adw":"scout","reason":"a question"}')).toMatchObject({
      ok: true,
      choice: { adw: "scout", confidence: "medium" },
    });
  });

  it("refuses an unknown ADW or no JSON at all", () => {
    expect(parseChoice('{"adw":"deploy","reason":"ship it"}').ok).toBe(false);
    expect(parseChoice("I would go with plan.").ok).toBe(false);
  });

  it("shows the confidence with the reason", () => {
    expect(choiceReason({ adw: "plan", reason: "spec only", confidence: "low" })).toBe(
      "spec only (low confidence)",
    );
  });
});

describe("AcpChooser", () => {
  it("returns the pick, in a folder of its own, and closes the session", async () => {
    const script = scripted([
      '{"adw":"build_test","reason":"small change with tests","confidence":"medium"}',
    ]);
    const chooser = new AcpChooser({
      wsUrl: "ws://x",
      cwd: "/tmp/kanban-chooser-test",
      session: script.session,
    });
    expect(await chooser.choose(card())).toEqual({
      adw: "build_test",
      reason: "small change with tests",
      confidence: "medium",
    });
    expect(script.cwd()).toBe("/tmp/kanban-chooser-test");
    expect(script.closed()).toBe(true);
  });

  it("asks once more when the reply isn't the JSON asked for", async () => {
    const script = scripted([
      "plan_build_test, I think",
      '{"adw":"plan_build_test","reason":"feature"}',
    ]);
    const chooser = new AcpChooser({
      wsUrl: "ws://x",
      cwd: "/tmp/kanban-chooser-test",
      session: script.session,
    });
    expect((await chooser.choose(card())).adw).toBe("plan_build_test");
    expect(script.asked[1]).toBe(FIX_JSON_PROMPT);
  });

  it("gives up after the retry, and never falls back to a default", async () => {
    const script = scripted(["no idea", "still no idea"]);
    const chooser = new AcpChooser({
      wsUrl: "ws://x",
      cwd: "/tmp/kanban-chooser-test",
      session: script.session,
    });
    await expect(chooser.choose(card())).rejects.toThrow("the chooser didn't answer with an ADW");
    expect(script.closed()).toBe(true);
  });

  it("says which hub to start when it can't connect", async () => {
    const chooser = new AcpChooser({
      wsUrl: "ws://localhost:3003/message",
      cwd: "/tmp/kanban-chooser-test",
      session: () => ({
        ask: async () => {
          throw new Error("connect ECONNREFUSED 127.0.0.1:3003");
        },
        close: () => {},
      }),
    });
    await expect(chooser.choose(card())).rejects.toThrow(
      "can't reach the ADW chooser at ws://localhost:3003/message -- start its hub",
    );
  });
});
