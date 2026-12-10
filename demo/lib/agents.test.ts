import { describe, expect, it } from "vitest";
import { AGENT_CONFIGS, deployedAgents, hubPortOf, LOCAL_AGENT_CONFIGS } from "./agents.ts";
import { readDeployment } from "./deployment.ts";

describe("AGENT_CONFIGS", () => {
  it("offers Claude, Codex and Antigravity, and no OpenCode", () => {
    const ids = AGENT_CONFIGS.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(["claude", "codex", "agy"]));
    expect(ids).not.toContain("opencode");
  });

  it("gives every agent its own hub port", () => {
    const ports = AGENT_CONFIGS.map((a) => new URL(a.wsUrl).port);
    expect(new Set(ports).size).toBe(ports.length);
  });
});

describe("deployedAgents", () => {
  const page = { protocol: "https:", host: "aos.newnext.tech" };
  const prod = readDeployment({
    VITE_ACP_HUB_BASE: "/acp",
    VITE_ACP_AGENTS: "claude,codex,agy,software-factory",
  });

  it("without a deployment, is every agent on its own localhost hub", () => {
    const agents = deployedAgents(LOCAL_AGENT_CONFIGS, readDeployment(undefined), page);
    expect(agents.map((a) => a.wsUrl)).toEqual(LOCAL_AGENT_CONFIGS.map((a) => a.wsUrl));
    expect(AGENT_CONFIGS.map((a) => a.id)).toEqual(LOCAL_AGENT_CONFIGS.map((a) => a.id));
  });

  it("deployed, offers only the agents named, each behind the page's origin", () => {
    const agents = deployedAgents(LOCAL_AGENT_CONFIGS, prod, page);
    expect(agents.map((a) => [a.id, a.wsUrl, a.hubPort])).toEqual([
      ["claude", "wss://aos.newnext.tech/acp/claude/message", 3003],
      ["codex", "wss://aos.newnext.tech/acp/codex/message", 3005],
      ["agy", "wss://aos.newnext.tech/acp/agy/message", 3007],
      ["software-factory", "wss://aos.newnext.tech/acp/software-factory/message", 3009],
    ]);
  });

  it("uses ws:// on a plain http page, and keeps every agent if none named is known", () => {
    const agents = deployedAgents(
      LOCAL_AGENT_CONFIGS,
      readDeployment({ VITE_ACP_HUB_BASE: "/acp", VITE_ACP_AGENTS: "nope" }),
      { protocol: "http:", host: "127.0.0.1:8088" },
    );
    expect(agents).toHaveLength(LOCAL_AGENT_CONFIGS.length);
    expect(agents[0]?.wsUrl).toBe("ws://127.0.0.1:8088/acp/claude/message");
    // The custom agent keeps the URL the user types
    expect(agents.find((a) => a.id === "custom")?.wsUrl).toBe("ws://localhost:8000/message");
  });

  it("names a hub by its own port, whatever URL the browser uses", () => {
    expect(hubPortOf({ wsUrl: "wss://aos.newnext.tech/acp/claude/message", hubPort: 3003 })).toBe(
      3003,
    );
    expect(hubPortOf({ wsUrl: "ws://localhost:3009/message" })).toBe(3009);
    expect(hubPortOf({ wsUrl: "wss://aos.newnext.tech/acp/x/message" })).toBeNull();
  });
});
