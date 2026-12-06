/**
 * A failure the factory can't fix by retrying: the user's environment has to change first (an
 * agent's bridge isn't running, the workspace isn't a git repo). The chat marks the stage
 * "needs you", and the message says what to do, in one line.
 */
export class BlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedError";
  }
}

/** An agent call that set `timeoutMs` got no answer in time; its member was asked to cancel. */
export class AgentTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentTimeoutError";
  }
}
