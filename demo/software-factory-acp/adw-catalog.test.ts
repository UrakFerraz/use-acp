import { describe, expect, it } from "vitest";
import {
  ADW_CONFIG_ID,
  ADWS,
  adwById,
  factoryCommands,
  factoryConfigOptions,
  parseAdwCommand,
  ROSTER_CONFIG_ID,
} from "./adw-catalog.ts";

describe("ADWS", () => {
  it("has all seven core ADWs with unique ids", () => {
    expect(ADWS.map((a) => a.id).sort()).toEqual(
      ["build", "plan", "plan_build", "plan_build_test", "prompt", "scout", "simple_sdlc"].sort(),
    );
  });

  it("every planned agent phase names an owning role", () => {
    for (const adw of ADWS) {
      for (const phase of adw.plannedPhases) {
        if (phase.kind === "agent") expect(phase.owner).toBeDefined();
      }
    }
  });

  it("plan_build_test plans a build, three test/fix rounds, then a commit", () => {
    const adw = adwById("plan_build_test");
    expect(adw?.plannedPhases.map((p) => p.name)).toEqual([
      "plan",
      "commit_plan",
      "build",
      "test_1",
      "fix_1",
      "test_2",
      "fix_2",
      "test_3",
      "fix_3",
      "commit_build",
    ]);
  });

  it("simple_sdlc requires every role", () => {
    const adw = adwById("simple_sdlc");
    expect(adw?.requiredRoles.sort()).toEqual(
      ["builder", "documenter", "planner", "reviewer"].sort(),
    );
  });
});

describe("adwById", () => {
  it("finds a known id and returns undefined for an unknown one", () => {
    expect(adwById("scout")?.name).toBe("Scout");
    expect(adwById("nope")).toBeUndefined();
  });
});

describe("factoryConfigOptions", () => {
  it("returns an ADW selector and a roster selector with the current values set", () => {
    const options = factoryConfigOptions("plan_build", "mixed");
    const adwOption = options.find((o) => o.id === ADW_CONFIG_ID);
    const rosterOption = options.find((o) => o.id === ROSTER_CONFIG_ID);
    expect(adwOption).toMatchObject({ type: "select", currentValue: "plan_build" });
    expect(rosterOption).toMatchObject({ type: "select", currentValue: "mixed" });
    expect(adwOption && "options" in adwOption ? adwOption.options.length : 0).toBe(ADWS.length);
  });
});

describe("factoryCommands", () => {
  it("lists one slash command per ADW", () => {
    const commands = factoryCommands();
    expect(commands.map((c) => c.name).sort()).toEqual(ADWS.map((a) => a.id).sort());
  });
});

describe("parseAdwCommand", () => {
  it("parses a bare adw command", () => {
    expect(parseAdwCommand("/scout where does auth live")).toEqual({
      adwId: "scout",
      agent: undefined,
      prompt: "where does auth live",
    });
  });

  it("parses an --agent override", () => {
    expect(parseAdwCommand("/prompt --agent builder fix the typo")).toEqual({
      adwId: "prompt",
      agent: "builder",
      prompt: "fix the typo",
    });
  });

  it("ignores an unknown --agent value", () => {
    expect(parseAdwCommand("/prompt --agent nope do it")).toEqual({
      adwId: "prompt",
      agent: undefined,
      prompt: "--agent nope do it",
    });
  });

  it("falls through to a plain prompt when there is no leading slash command", () => {
    expect(parseAdwCommand("just do the thing")).toEqual({ prompt: "just do the thing" });
  });

  it("falls through when the slash command isn't a known ADW", () => {
    expect(parseAdwCommand("/help me")).toEqual({ prompt: "/help me" });
  });

  it("handles a command with no trailing text", () => {
    expect(parseAdwCommand("/scout")).toEqual({ adwId: "scout", agent: undefined, prompt: "" });
  });
});
