import { get } from "node:http";

/**
 * What already listens on a port the hub wanted: another hub answers `GET /status` with the
 * agent command it serves, which is what the "port in use" message needs to be useful.
 * Resolves to null for anything that isn't a hub, or doesn't answer within a second.
 */
export function describePortHolder(port: number, host = "127.0.0.1"): Promise<string[] | null> {
  return new Promise((resolve) => {
    const request = get({ host, port, path: "/status", timeout: 1000 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          const command = (JSON.parse(body) as { command?: unknown }).command;
          resolve(
            Array.isArray(command) && command.every((part) => typeof part === "string")
              ? (command as string[])
              : null,
          );
        } catch {
          resolve(null);
        }
      });
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(null));
  });
}

/** Why a hub can't start on `port`, and what to do: `holder` is the hub already there, if any */
export function portInUseMessage(port: number, wanted: string[], holder: string[] | null): string {
  if (!holder) return `port ${port} is already in use by another program.`;
  const running = holder.join(" ");
  if (running === wanted.join(" ")) {
    return `port ${port} already has this hub running ("${running}"). Nothing to start: use it, or stop it first (Ctrl-C in its terminal).`;
  }
  return `port ${port} is taken by a hub for "${running}". Stop it first, or use this agent's own port.`;
}
