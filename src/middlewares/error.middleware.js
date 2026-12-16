import { ZodError } from "zod";
import { env } from "../config/env.js";

/**
 * Centralized Express error-handling middleware.
 */
export const errorMiddleware = (err, _req, res, _next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || "Internal server error";
  let details = err.details || null;

  if (err instanceof ZodError) {
    statusCode = 400;
    message = "Validation error";
    details = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  }

  const payload = {
    success: false,
    statusCode,
    message,
    ...(details ? { details } : {}),
    ...(env.nodeEnv === "development" && err.stack ? { stack: err.stack } : {}),
  };

  res.status(statusCode).json(payload);
};
