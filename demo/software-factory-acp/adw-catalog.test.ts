import { describe, expect, it } from "vitest";
import {
  ADW_CONFIG_ID,
  ADWS,
  adwById,
  CONFIG_CONFIG_ID,
  CONFIG_PRESETS,
  factoryCommands,
  factoryConfigOptions,
  parseAdwCommand,
} from "./adw-catalog.ts";

describe("ADWS", () => {
  it("has upstream's twelve ADWs, then the design-system ones, the launchpad's release and maintenance ADWs, and the recovery test, with unique ids and scripts", () => {
    expect(ADWS.map((a) => a.id)).toEqual([
      "prompt",
      "scout",
      "plan",
      "build",
      "build_review",
      "build_test",
      "document",
      "plan_build",
      "plan_build_test",
      "plan_build_test_quality",
      "quality",
      "simple_sdlc",
      "ds_component",
      "ds_landing",
      "lp_release",
      "lp_revert",
      "lp_content",
      "lp_change",
      "lp_deps",
      "hello_world",
    ]);
    expect(new Set(ADWS.map((a) => a.script)).size).toBe(ADWS.length);
    for (const adw of ADWS) expect(adw.script).toBe(`adw_${adw.id}`);
  });

  it("every ADW opens with the engineer's request", () => {
    for (const adw of ADWS)
      expect(adw.plannedPhases[0]).toMatchObject({ name: "request", kind: "engineer" });
  });

  it("every agent phase is owned by an agent the ADW requires", () => {
    for (const adw of ADWS) {
      for (const phase of adw.plannedPhases.filter((p) => p.kind === "agent")) {
        // adw_prompt's agent is picked at run time (--agent); builder is its default
        expect(
          [...adw.requiredAgents, ...(adw.optionalAgents ?? [])],
          `${adw.id}/${phase.name}`,
        ).toContain(phase.owner);
      }
    }
  });

  it("an optional phase's certainAfter names a phase that comes before it", () => {
    for (const adw of ADWS) {
      adw.plannedPhases.forEach((phase, index) => {
        if (!phase.certainAfter) return;
        const before = adw.plannedPhases.slice(0, index).map((p) => p.name);
        expect(before, `${adw.id}/${phase.name}`).toContain(phase.certainAfter);
      });
    }
  });

  it("names are unique within each ADW", () => {
    for (const adw of ADWS) {
      const names = adw.plannedPhases.map((p) => p.name);
      expect(new Set(names).size, adw.id).toBe(names.length);
    }
  });
});

describe("adwById", () => {
  it("finds a known id and returns undefined for an unknown one", () => {
    expect(adwById("build_review")?.name).toBe("Build + Review");
    expect(adwById("nope")).toBeUndefined();
  });
});

describe("factoryConfigOptions", () => {
  it("offers an ADW selector and a config selector with the current values set", () => {
    const [adw, config] = factoryConfigOptions("simple_sdlc", "frontier");
    expect(adw).toMatchObject({ id: ADW_CONFIG_ID, currentValue: "simple_sdlc" });
    expect(config).toMatchObject({ id: CONFIG_CONFIG_ID, currentValue: "frontier" });
    expect(config?.type === "select" && config.options).toHaveLength(CONFIG_PRESETS.length);
  });
});

describe("factoryCommands", () => {
  it("lists one slash command per ADW", () => {
    expect(factoryCommands().map((c) => c.name)).toEqual(ADWS.map((a) => a.id));
  });
});

describe("parseAdwCommand", () => {
  it("parses a bare ADW command", () => {
    expect(parseAdwCommand("/plan_build add a /health endpoint")).toEqual({
      adwId: "plan_build",
      prompt: "add a /health endpoint",
    });
  });

  it("parses upstream's flags, in any order, before the request", () => {
    expect(parseAdwCommand("/document --base HEAD~3 --config=frontier write it up")).toEqual({
      adwId: "document",
      base: "HEAD~3",
      config: "frontier",
      prompt: "write it up",
    });
    expect(parseAdwCommand("/prompt --agent reviewer is this safe?")).toMatchObject({
      agent: "reviewer",
      prompt: "is this safe?",
    });
  });

  it("takes the launchpad branch a run works on", () => {
    expect(
      parseAdwCommand("/lp_change --branch aos/card-7 --config design-system fix the hero"),
    ).toEqual({
      adwId: "lp_change",
      branch: "aos/card-7",
      config: "design-system",
      prompt: "fix the hero",
    });
  });

  it("falls through to a plain prompt without a known leading ADW command", () => {
    expect(parseAdwCommand("just do it")).toEqual({ prompt: "just do it" });
    expect(parseAdwCommand("/nope do it")).toEqual({ prompt: "/nope do it" });
  });

  it("handles a command with no request", () => {
    expect(parseAdwCommand("/quality")).toEqual({ adwId: "quality", prompt: "" });
  });
});
