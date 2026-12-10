/**
 * How this build of the demo is deployed. The values come from Vite's env at build time
 * (deploy/Dockerfile sets them for production); in dev, in tests, on GitHub Pages and on Node
 * (the factory imports demo/lib/agents.ts) none is set, and the demo behaves as it always has.
 */
export interface Deployment {
  /** Where the hubs are behind the page's own origin ("/acp"); empty: each on its localhost port */
  hubBase: string;
  /** The agents this deployment offers, by id; empty: all of them */
  agentIds: string[];
  /** Whether Newio (its screen, its sidebar list and its Peek windows) is part of the build */
  newio: boolean;
  /**
   * The folder a session starts in until one is picked: /tmp, unless the deployment keeps its
   * work elsewhere (in production, /workspaces: a volume, and the root of the folder picker)
   */
  defaultFolder: string;
}

type Env = Record<string, string | boolean | undefined>;

/** Reads the deployment from an env, as Vite exposes it (`import.meta.env`) */
export function readDeployment(env: Env | undefined): Deployment {
  const value = (key: string) => {
    const v = env?.[key];
    return typeof v === "string" ? v.trim() : "";
  };
  return {
    hubBase: value("VITE_ACP_HUB_BASE").replace(/\/+$/, ""),
    agentIds: value("VITE_ACP_AGENTS")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
    newio: value("VITE_NEWIO") !== "off",
    defaultFolder: absoluteFolder(value("VITE_ACP_DEFAULT_FOLDER")) ?? "/tmp",
  };
}

function absoluteFolder(path: string): string | null {
  if (!path.startsWith("/")) return null;
  return path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;
}

// On Node `import.meta.env` is undefined; in a Vite build it is replaced with the build's env
export const DEPLOYMENT: Deployment = readDeployment(
  (import.meta as ImportMeta & { env?: Env }).env,
);
