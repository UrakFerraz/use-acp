import type { AddressInfo } from "node:net";
import { afterEach } from "vitest";
import { type AppOptions, createApp } from "./app.ts";
import type { Queryable } from "./db.ts";

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** Serves the app on a random port for the duration of one request. */
export async function request(
  db: Queryable,
  path: string,
  init?: RequestInit,
  options?: AppOptions,
) {
  const server = createApp(db, options).listen(0, "127.0.0.1");
  closers.push(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

export function post(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}
