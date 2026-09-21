import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({ error: "not_found", message: `No route for ${req.method} ${req.path}` });
};

/**
 * JSON errors for every failure. A validation error is the caller's fault and says which field;
 * anything else is ours, and is logged rather than sent, because a driver error can carry SQL.
 */
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: "invalid_request",
      issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
    return;
  }

  // body-parser tags malformed or oversized bodies with a 4xx status
  const status = (error as { status?: number }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    const code = status === 403 ? "forbidden" : status === 404 ? "not_found" : "bad_request";
    res.status(status).json({ error: code, message: (error as Error).message });
    return;
  }

  console.error("[api] unhandled error:", error);
  res.status(500).json({ error: "internal_error" });
};
