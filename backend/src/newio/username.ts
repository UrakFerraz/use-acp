/**
 * Newio usernames: 3–24 characters of letters, numbers and single internal underscores, starting
 * with a letter and never ending with `_`. Case-insensitive, and they can never change.
 * demo/lib/newio/username.ts keeps a copy for the UI's live hint; both have tests.
 */
export const USERNAME_HINT =
  "3–24 characters, starts with a letter, letters/numbers/_, no trailing or repeated _.";

const PATTERN = /^[A-Za-z](?:_?[A-Za-z0-9])*$/;

export function isValidUsername(username: string): boolean {
  return username.length >= 3 && username.length <= 24 && PATTERN.test(username);
}
