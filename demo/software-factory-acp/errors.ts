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

/**
 * A failure the run can repair: a code stage found the work broken (Strapi never loaded the
 * schema, the smoke test printed the wrong thing). Throw it instead of BlockedError when the
 * fix is in the code, not in the user's environment; recover() sends it back to the builder.
 */
export class RecoverableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoverableError";
  }
}
