import { isDatabaseConnected } from "../config/db.js";
import { ApiError } from "../utils/ApiError.js";

/**
 * Ensures MongoDB is connected before handling normal database-backed API requests.
 */
export const requireDatabase = (_req, _res, next) => {
  if (!isDatabaseConnected()) {
    return next(
      new ApiError(
        503,
        "Database is currently unavailable. Please configure MONGODB_URI and verify connectivity."
      )
    );
  }
  return next();
};
