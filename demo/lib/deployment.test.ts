import { describe, expect, it } from "vitest";
import { DEPLOYMENT, readDeployment } from "./deployment.ts";

describe("readDeployment", () => {
  it("is the demo as it always was when nothing is set (dev, tests, GitHub Pages, Node)", () => {
    const none = { hubBase: "", agentIds: [], newio: true };
    expect(readDeployment(undefined)).toEqual(none);
    expect(readDeployment({ MODE: "test", DEV: true })).toEqual(none);
    expect(DEPLOYMENT).toEqual(none);
  });

  it("reads the hub base, the agents offered and the Newio switch", () => {
    expect(
      readDeployment({
        VITE_ACP_HUB_BASE: "/acp/",
        VITE_ACP_AGENTS: " claude, codex,agy ,software-factory,",
        VITE_NEWIO: "off",
      }),
    ).toEqual({
      hubBase: "/acp",
      agentIds: ["claude", "codex", "agy", "software-factory"],
      newio: false,
    });
  });
});
