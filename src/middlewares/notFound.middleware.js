import { ApiError } from "../utils/ApiError.js";

/**
 * Handles unmatched routes by forwarding a 404 ApiError to the error middleware.
 */
export const notFoundMiddleware = (req, _res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};
