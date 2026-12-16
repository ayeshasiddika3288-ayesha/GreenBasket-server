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
    message = err.issues[0]?.message || "Validation error";
    details = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  } else if (err?.code === 11000) {
    statusCode = 409;
    const duplicateField = Object.keys(err.keyPattern || {})[0] || "field";
    message = `An account or record with this ${duplicateField} already exists.`;
  } else if (err?.name === "CastError") {
    statusCode = 400;
    message = `Invalid ${err.path || "identifier"} format.`;
  } else if (err?.name === "ValidationError") {
    statusCode = 400;
    const firstErr = Object.values(err.errors || {})[0];
    message = firstErr?.message || "Database validation failed.";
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
