import type { ErrorRequestHandler } from "express";

/** A refusal the caller can act on: its status and code go out as-is */
export class NewioError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "NewioError";
    this.status = status;
    this.code = code;
  }
}

export const forbidden = (message: string) => new NewioError(403, "forbidden", message);
export const notFound = (message: string) => new NewioError(404, "not_found", message);
export const conflict = (code: string, message: string) => new NewioError(409, code, message);
export const badRequest = (code: string, message: string) => new NewioError(400, code, message);
export const limitReached = (message: string) => new NewioError(422, "limit_reached", message);

/** Answers a NewioError; anything else goes on to the app's own error handler */
export const newioErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof NewioError) {
    res.status(error.status).json({ error: error.code, message: error.message });
    return;
  }
  next(error);
};
