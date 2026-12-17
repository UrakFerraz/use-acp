import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchAuthSession,
  isSessionEnded,
  loginIsOff,
  loginUrlFor,
  nextAfterLogin,
  signIn,
  signInMessage,
} from "./auth.ts";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("nextAfterLogin", () => {
  it("goes back to where the gateway stopped you, and only ever on this site", () => {
    expect(nextAfterLogin("?next=%2Fuse-acp%2F%23%2Fkanban")).toBe("/use-acp/#/kanban");
    expect(nextAfterLogin("")).toBe("/use-acp/");
    expect(nextAfterLogin("?next=%2F%2Fevil.example")).toBe("/use-acp/");
    expect(nextAfterLogin("?next=https%3A%2F%2Fevil.example")).toBe("/use-acp/");
    expect(nextAfterLogin("?next=%2F%5Cevil.example")).toBe("/use-acp/");
  });

  it("keeps the #fragment the browser carried over the redirect", () => {
    expect(nextAfterLogin("?next=%2Fuse-acp%2F", "#/software-factory")).toBe(
      "/use-acp/#/software-factory",
    );
    expect(nextAfterLogin("?next=%2Fuse-acp%2F%23%2Fkanban", "#/other")).toBe("/use-acp/#/kanban");
  });

  it("is the inverse of loginUrlFor", () => {
    const url = loginUrlFor({ pathname: "/use-acp/", search: "?x=1", hash: "#/kanban/c1" });
    expect(url).toBe("/login?next=%2Fuse-acp%2F%3Fx%3D1%23%2Fkanban%2Fc1");
    expect(nextAfterLogin(url.slice(url.indexOf("?")))).toBe("/use-acp/?x=1#/kanban/c1");
  });
});

describe("signIn", () => {
  it("tells a wrong password, a lockout and a dead server apart", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(204, null)));
    expect(await signIn("urak", "pw")).toEqual({ ok: true });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(json(401, { error: "invalid_credentials" })),
    );
    expect(await signIn("urak", "pw")).toEqual({ ok: false, reason: "invalid" });

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json(429, { retryAfterSeconds: 600 }, { "retry-after": "600" })),
    );
    expect(await signIn("urak", "pw")).toEqual({
      ok: false,
      reason: "blocked",
      retryAfterSeconds: 600,
    });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("offline")));
    expect(await signIn("urak", "pw")).toEqual({ ok: false, reason: "network" });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(502, {})));
    expect(await signIn("urak", "pw")).toEqual({ ok: false, reason: "unavailable" });

    // a server with no login (a developer's machine)
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(json(404, { error: "not_found", message: "Login is off" })),
    );
    expect(await signIn("urak", "pw")).toEqual({ ok: false, reason: "off" });
    expect(signInMessage({ ok: false, reason: "off" })).toContain("open the app");
  });

  it("words each failure for a person", () => {
    expect(signInMessage({ ok: false, reason: "invalid" })).toBe("Wrong user name or password.");
    expect(signInMessage({ ok: false, reason: "blocked", retryAfterSeconds: 600 })).toBe(
      "Too many failed attempts. Try again in 10 minutes.",
    );
    expect(signInMessage({ ok: false, reason: "blocked", retryAfterSeconds: 5 })).toBe(
      "Too many failed attempts. Try again in 1 minute.",
    );
  });
});

describe("fetchAuthSession", () => {
  it("is 'no login' wherever the server has none, or there is no server (GitHub Pages)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(json(200, { enabled: false, user: null })),
    );
    expect(await fetchAuthSession()).toEqual({ enabled: false, user: null });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(404, { error: "not_found" })));
    expect(await fetchAuthSession()).toEqual({ enabled: false, user: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(json(200, { enabled: true, user: "urak" })),
    );
    expect(await fetchAuthSession()).toEqual({ enabled: true, user: "urak" });
  });
});

describe("isSessionEnded", () => {
  it("is a 401 from the login on an API call, and nothing else", async () => {
    const ended = () => json(401, { error: "unauthenticated" });
    expect(await isSessionEnded("/api/kanban/cards", ended())).toBe(true);
    expect(
      await isSessionEnded("/api/auth/login", json(401, { error: "invalid_credentials" })),
    ).toBe(false);
    expect(await isSessionEnded("/api/kanban/cards", json(401, { error: "other" }))).toBe(false);
    expect(await isSessionEnded("/api/kanban/cards", json(200, {}))).toBe(false);
    expect(await isSessionEnded("https://elsewhere.example/x", ended())).toBe(false);
  });
});

describe("loginIsOff", () => {
  it("is true only when the server answers that it has no login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(json(200, { enabled: false, user: null })),
    );
    expect(await loginIsOff()).toBe(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(200, { enabled: true, user: null })));
    expect(await loginIsOff()).toBe(false);
  });

  it("is false when the answer fails, so production never leaves the login page by mistake", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(500, { enabled: false })));
    expect(await loginIsOff()).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(200, null)));
    expect(await loginIsOff()).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("offline")));
    expect(await loginIsOff()).toBe(false);
  });
});
