/**
 * Which messages a viewer sees, as one SQL predicate shared by normal reads and Peek: rows meant
 * for everyone in the conversation, plus the rows addressed to the viewer alone (an owner's view
 * of their agent's thoughts, tool calls and permission requests). Membership is checked
 * separately, by the caller.
 *
 * `alias` is the newio_messages alias and `param` the placeholder holding the viewer's id.
 */
export function visibleTo(alias: string, param: string): string {
  return `(${alias}.visible_to IS NULL OR ${alias}.visible_to = ${param})`;
}
