/**
 * The name this tab gives itself to a bridge that keeps agents across reloads (demo/hub): the same
 * name after a reload means the same agent processes. It lives in `sessionStorage`, which a reload
 * (and a hot reload) keeps and a new tab does not, so tabs never share an agent by accident.
 */

/** Where this tab's hub client id lives; exported so a Peek window can drop the copy it inherits */
export const CLIENT_ID_KEY = "acp-demo:client-id";
const KEY = CLIENT_ID_KEY;

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

// What a bridge accepts as an id (see clientIdFromProtocol in demo/hub/args.ts)
const VALID = /^[A-Za-z0-9._-]{1,128}$/;

let cached: string | null = null;

/** This tab's id: kept in storage when it can be, else for as long as the page lives. */
export function getClientId(
  store: Store | null = defaultStore(),
  make: () => string = () => crypto.randomUUID(),
): string {
  try {
    const stored = store?.getItem(KEY);
    if (stored && VALID.test(stored)) return stored;
  } catch {}
  // A tab whose storage is blocked still keeps one id until it reloads
  let id: string;
  if (store === defaultStore()) {
    cached ??= make();
    id = cached;
  } else {
    id = make();
  }
  try {
    store?.setItem(KEY, id);
  } catch {}
  return id;
}
