/**
 * The browser's side of the login (backend/src/routes/auth.ts). On a developer's machine the
 * backend has no login: the session says so, and nothing here changes what the demo does.
 */

export interface AuthSession {
  /** Whether this server has a login at all */
  enabled: boolean;
  user: string | null;
}

export type SignInResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "network" | "unavailable" | "off" }
  | { ok: false; reason: "blocked"; retryAfterSeconds: number };

export const LOGIN_PATH = "/login";
export const APP_HOME = "/use-acp/";

export async function fetchAuthSession(): Promise<AuthSession> {
  try {
    const res = await fetch("/api/auth/session", { credentials: "same-origin" });
    if (!res.ok) return { enabled: false, user: null };
    const body = (await res.json()) as Partial<AuthSession>;
    return {
      enabled: body.enabled === true,
      user: typeof body.user === "string" ? body.user : null,
    };
  } catch {
    return { enabled: false, user: null };
  }
}

/**
 * Whether this server says it has no login (a developer's machine): only an answer that says so.
 * A failed or odd answer is not "off", so a backend that is down for a moment never takes a person
 * off the login page in production, where the gateway would send them straight back.
 */
export async function loginIsOff(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/session", { credentials: "same-origin" });
    if (res.status !== 200) return false;
    const body = (await res.json()) as { enabled?: unknown } | null;
    return body?.enabled === false;
  } catch {
    return false;
  }
}

export async function signIn(user: string, password: string): Promise<SignInResult> {
  let res: Response;
  try {
    res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user, password }),
    });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (res.ok) return { ok: true };
  if (res.status === 401) return { ok: false, reason: "invalid" };
  // The backend answers 404 when it has no login at all
  if (res.status === 404) return { ok: false, reason: "off" };
  if (res.status === 429) {
    const body = (await res.json().catch(() => ({}))) as { retryAfterSeconds?: unknown };
    const header = Number(res.headers.get("retry-after"));
    const seconds =
      typeof body.retryAfterSeconds === "number" ? body.retryAfterSeconds : header || 60;
    return { ok: false, reason: "blocked", retryAfterSeconds: seconds };
  }
  return { ok: false, reason: "unavailable" };
}

/** What a failed sign-in tells the person, in their terms */
export function signInMessage(result: Exclude<SignInResult, { ok: true }>): string {
  switch (result.reason) {
    case "invalid":
      return "Wrong user name or password.";
    case "blocked": {
      const minutes = Math.max(1, Math.ceil(result.retryAfterSeconds / 60));
      return `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }
    case "network":
      return "Could not reach the server. Check your connection and try again.";
    case "off":
      return "This server has no login: open the app directly.";
    default:
      return "The server could not sign you in right now. Try again in a moment.";
  }
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  window.location.assign(LOGIN_PATH);
}

/** Where to go after signing in: `next` when it stays on this site, else the app's home */
export function nextAfterLogin(search: string, hash = ""): string {
  const next = new URLSearchParams(search).get("next");
  const safe = next && /^\/(?![/\\])/.test(next) && !next.includes("\\") ? next : APP_HOME;
  // The gateway's redirect never sees a #fragment, but the browser carries it over to /login
  return hash && !safe.includes("#") ? `${safe}${hash}` : safe;
}

/** The login page's URL for coming back to where this page is now */
export function loginUrlFor(location: Pick<Location, "pathname" | "search" | "hash">): string {
  const here = `${location.pathname}${location.search}${location.hash}`;
  return `${LOGIN_PATH}?next=${encodeURIComponent(here)}`;
}

/** Whether a response means the session ended: a 401 the login wrote, not any other */
export async function isSessionEnded(url: string, res: Response): Promise<boolean> {
  if (res.status !== 401) return false;
  const path = new URL(url, window.location.href).pathname;
  if (!path.startsWith("/api/") || path.startsWith("/api/auth/")) return false;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null;
  return body?.error === "unauthenticated";
}

/**
 * Sends the page to the login when the session ends while it is open (it lasts AUTH_SESSION_DAYS).
 * Every /api call in the demo goes through fetch, so one wrapper covers them all.
 */
export function installSignInRedirect(): void {
  const original = window.fetch.bind(window);
  let leaving = false;
  window.fetch = async (input, init) => {
    const res = await original(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!leaving && (await isSessionEnded(url, res))) {
      leaving = true;
      window.location.assign(loginUrlFor(window.location));
    }
    return res;
  };
}
