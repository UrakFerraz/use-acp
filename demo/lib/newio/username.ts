/**
 * The UI's copy of backend/src/newio/username.ts, for the live hint under the username field.
 * The backend is what enforces it; both sides have tests so they can't drift.
 */
export const USERNAME_HINT =
  "3–24 characters, starts with a letter, letters/numbers/_, no trailing or repeated _.";

const PATTERN = /^[A-Za-z](?:_?[A-Za-z0-9])*$/;

export function isValidUsername(username: string): boolean {
  return username.length >= 3 && username.length <= 24 && PATTERN.test(username);
}
