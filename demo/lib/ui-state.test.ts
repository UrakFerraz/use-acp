import { describe, expect, test } from "vitest";
import { forgetLastSession, readUiState, writeUiState } from "./ui-state.js";

const IDS = {
  agents: ["claude", "teams", "software-factory"],
  teams: ["geo", "solo"],
  adws: ["prompt", "build"],
  configs: ["claude-only", "mixed"],
};

function memory(initial?: string) {
  const data: Record<string, string> =
    initial === undefined ? {} : { "acp-demo:ui-state": initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe("ui state", () => {
  test("what was written is read back", () => {
    const store = memory();
    writeUiState(
      { agentId: "teams", teamId: "geo", adwId: "build", configId: "mixed", view: "observability" },
      store,
    );
    writeUiState({ lastSessionByAgent: { claude: "s1" } }, store);
    writeUiState({ lastSessionByAgent: { teams: "s2" } }, store);
    expect(readUiState(IDS, store)).toEqual({
      agentId: "teams",
      teamId: "geo",
      adwId: "build",
      configId: "mixed",
      view: "observability",
      lastSessionByAgent: { claude: "s1", teams: "s2" },
    });
  });

  test("the Process Guardian page is remembered too", () => {
    const store = memory();
    writeUiState({ view: "guardian" }, store);
    expect(readUiState(IDS, store).view).toBe("guardian");
  });

  test("a later write replaces a field and keeps the rest", () => {
    const store = memory();
    writeUiState({ agentId: "claude", teamId: "geo" }, store);
    writeUiState({ agentId: "teams" }, store);
    expect(readUiState(IDS, store)).toMatchObject({ agentId: "teams", teamId: "geo" });
  });

  test("anything that no longer names something real is dropped", () => {
    const store = memory(
      JSON.stringify({
        agentId: "gone",
        teamId: "geo",
        adwId: 7,
        view: "factory",
        lastSessionByAgent: { claude: "s1", gone: "s2", teams: 5, "software-factory": "" },
      }),
    );
    expect(readUiState(IDS, store)).toEqual({
      agentId: undefined,
      teamId: "geo",
      adwId: undefined,
      configId: undefined,
      view: undefined,
      lastSessionByAgent: { claude: "s1" },
    });
  });

  test("empty, corrupt or blocked storage reads as nothing, and writing never throws", () => {
    const nothing = { lastSessionByAgent: {} };
    expect(readUiState(IDS, memory())).toMatchObject(nothing);
    expect(readUiState(IDS, memory("{oops"))).toEqual(nothing);
    expect(readUiState(IDS, memory("[1,2]"))).toEqual(nothing);
    expect(readUiState(IDS, null)).toEqual(nothing);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readUiState(IDS, blocked)).toEqual(nothing);
    expect(() => writeUiState({ agentId: "claude" }, blocked)).not.toThrow();
    expect(() => writeUiState({ agentId: "claude" }, null)).not.toThrow();
  });

  test("forgetting a session only forgets it when it is still the one remembered", () => {
    const store = memory();
    writeUiState({ lastSessionByAgent: { claude: "s1", teams: "s2" } }, store);
    forgetLastSession("claude", "other", store);
    expect(readUiState(IDS, store).lastSessionByAgent).toEqual({ claude: "s1", teams: "s2" });
    forgetLastSession("claude", "s1", store);
    expect(readUiState(IDS, store).lastSessionByAgent).toEqual({ teams: "s2" });
  });
});
