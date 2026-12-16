import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { verifyAccessToken } from "../utils/jwt.js";

const extractToken = (req) => {
  const cookieToken = req.cookies?.[env.jwtCookieName];
  if (cookieToken) return cookieToken;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }

  return null;
};

/**
 * Authenticates the request using the HttpOnly JWT cookie (or Bearer fallback)
 * and loads the authoritative user record from MongoDB.
 */
export const authenticate = async (req, _res, next) => {
  const token = extractToken(req);
  if (!token) {
    return next(new ApiError(401, "Authentication required. Please log in."));
  }

  const decoded = verifyAccessToken(token);
  const user = await User.findById(decoded.sub);
  if (!user) {
    return next(new ApiError(401, "Authenticated user no longer exists."));
  }

  req.user = user;
  return next();
};

/**
 * Ensures the authenticated user's account is active.
 */
export const requireActiveAccount = (req, _res, next) => {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required."));
  }

  if (req.user.status === "pending") {
    return next(
      new ApiError(
        403,
        "Your Store Manager account is pending administrator approval."
      )
    );
  }

  if (req.user.status !== "active") {
    return next(
      new ApiError(
        403,
        "Your account is inactive. Please contact an administrator."
      )
    );
  }

  return next();
};

/**
 * Authorizes access for specific user roles using server-side req.user.role.
 */
export const authorizeRoles = (...allowedRoles) => (req, _res, next) => {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required."));
  }

  if (!allowedRoles.includes(req.user.role)) {
    return next(
      new ApiError(403, "You do not have permission to access this resource.")
    );
  }

  return next();
};

/**
 * Enforces that Store Managers can only access resources belonging to their assigned store.
 * Admins are permitted unless restricted by authorizeRoles.
 */
export const requireAssignedStore =
  (storeParamKey = "storeId") =>
  (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, "Authentication required."));
    }

    if (req.user.role === "admin") {
      return next();
    }

    if (req.user.role !== "store_manager") {
      return next(
        new ApiError(403, "Store Manager or Admin authorization required.")
      );
    }

    if (req.user.status !== "active") {
      return next(
        new ApiError(403, "Store Manager account is not active.")
      );
    }

    if (!req.user.assignedStore) {
      return next(
        new ApiError(
          403,
          "No store has been assigned to this Store Manager account yet."
        )
      );
    }

    const assignedStoreId = req.user.assignedStore.toString();
    const requestedStoreId =
      req.params?.[storeParamKey] ||
      req.body?.[storeParamKey] ||
      req.query?.[storeParamKey];

    if (requestedStoreId && String(requestedStoreId) !== assignedStoreId) {
      return next(
        new ApiError(
          403,
          "Access denied. Store Managers can only access their assigned store."
        )
      );
    }

    req.storeId = assignedStoreId;
    return next();
  };
