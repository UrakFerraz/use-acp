import { describe, expect, it } from "vitest";
import { DEPLOYMENT, readDeployment } from "./deployment.ts";

describe("readDeployment", () => {
  it("is the demo as it always was when nothing is set (dev, tests, GitHub Pages, Node)", () => {
    const none = { hubBase: "", agentIds: [], newio: true, defaultFolder: "/tmp" };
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
        VITE_ACP_DEFAULT_FOLDER: "/workspaces/",
      }),
    ).toEqual({
      hubBase: "/acp",
      agentIds: ["claude", "codex", "agy", "software-factory"],
      newio: false,
      defaultFolder: "/workspaces",
    });
  });

  it("keeps /tmp as the default folder unless an absolute path is given", () => {
    expect(readDeployment({ VITE_ACP_DEFAULT_FOLDER: "workspaces" }).defaultFolder).toBe("/tmp");
    expect(readDeployment({ VITE_ACP_DEFAULT_FOLDER: " " }).defaultFolder).toBe("/tmp");
    expect(readDeployment({ VITE_ACP_DEFAULT_FOLDER: "/" }).defaultFolder).toBe("/");
  });
});
