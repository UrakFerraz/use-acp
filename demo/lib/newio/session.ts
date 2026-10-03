/**
 * Which local account this browser is signed in as. Shared by the main view and Peek windows
 * (same origin, same storage), so a Peek window acts as the same owner.
 */
const KEY = "newio:account-id";

export function readAccountId(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function writeAccountId(id: string | null): void {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode or blocked storage: the choice just won't survive a reload
  }
}
