/**
 * `@username` mentions in a message body, lowercased and deduplicated. `@everyone` is kept as the
 * literal "everyone". An `@` glued to a word before it (an email address) is not a mention.
 */
export function parseMentions(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/(^|[^\w@])@([A-Za-z][A-Za-z0-9_]{1,23})\b/g)) {
    const name = match[2];
    if (name) found.add(name.toLowerCase());
  }
  return [...found];
}
