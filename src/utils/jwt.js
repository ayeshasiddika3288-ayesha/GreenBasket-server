import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { ApiError } from "./ApiError.js";

const ensureJwtSecret = () => {
  if (!env.jwtSecret) {
    throw new ApiError(
      500,
      "JWT_SECRET is not configured on the server environment."
    );
  }
  return env.jwtSecret;
};

export const signAccessToken = (user) => {
  const secret = ensureJwtSecret();
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
    },
    secret,
    {
      expiresIn: env.jwtExpiresIn,
    }
  );
};

export const verifyAccessToken = (token) => {
  const secret = ensureJwtSecret();
  try {
    return jwt.verify(token, secret);
  } catch {
    throw new ApiError(401, "Invalid or expired authentication token.");
  }
};
