/** The href prefix a highlighted mention renders behind, so the markdown renderer can style it */
export const MENTION_HREF = "#mention:";

/**
 * Turns `@username` for known usernames into markdown links (`[@name](#mention:name)`) that the
 * message renderer draws as mention chips. Code spans and blocks are left alone, and so is an `@`
 * glued to a word (an email address). `@everyone` always counts.
 */
export function linkMentions(body: string, usernames: Iterable<string>): string {
  const known = new Set([...usernames].map((name) => name.toLowerCase()));
  known.add("everyone");
  // Odd segments are code (between backtick fences or spans); only even ones are prose
  return body
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((segment, index) =>
      index % 2 === 1
        ? segment
        : segment.replace(
            /(^|[^\w@[\]])@([A-Za-z][A-Za-z0-9_]{1,23})\b/g,
            (match, before: string, name: string) =>
              known.has(name.toLowerCase())
                ? `${before}[@${name}](${MENTION_HREF}${name.toLowerCase()})`
                : match,
          ),
    )
    .join("");
}

/**
 * The mention being typed at the caret, for the composer's autocomplete: where its `@` is and
 * what follows it so far. Null when the caret isn't inside a mention.
 */
export function activeMention(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([A-Za-z0-9_]{0,24})$/.exec(before);
  if (!match) return null;
  const query = match[2] ?? "";
  return { start: caret - query.length - 1, query };
}

/** Replaces the mention being typed with `@username ` and returns the new text and caret */
export function completeMention(
  text: string,
  mention: { start: number; query: string },
  username: string,
): { text: string; caret: number } {
  const end = mention.start + 1 + mention.query.length;
  const insert = `@${username} `;
  return {
    text: text.slice(0, mention.start) + insert + text.slice(end),
    caret: mention.start + insert.length,
  };
}
