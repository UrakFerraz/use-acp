/**
 * Environment capture for an agent's runtime, as `newio agent add --env-sync basic|all` does.
 * The daemon never passes its own environment through, so whatever the agent needs is captured
 * once and stored with its runtime. Here "your shell" is the environment the backend started in.
 */
export type EnvSyncMode = "basic" | "all";

const BASIC = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TZ", "TMPDIR"];
/** Per-process bookkeeping that never makes sense to copy */
const NEVER = new Set(["PWD", "OLDPWD", "_", "SHLVL"]);

export function captureEnv(
  mode: EnvSyncMode,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const captured: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || NEVER.has(key)) continue;
    if (mode === "all" || BASIC.includes(key) || key.startsWith("LC_")) captured[key] = value;
  }
  return captured;
}
