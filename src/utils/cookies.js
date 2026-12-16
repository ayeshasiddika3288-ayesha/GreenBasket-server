import { env } from "../config/env.js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const getAuthCookieOptions = () => {
  const isProd = env.nodeEnv === "production";
  return {
    httpOnly: true,
    secure: env.cookieSecure || isProd,
    sameSite: isProd ? "none" : "lax",
    path: "/",
    maxAge: SEVEN_DAYS_MS,
  };
};

export const setAuthCookie = (res, token) => {
  res.cookie(env.jwtCookieName, token, getAuthCookieOptions());
};

export const clearAuthCookie = (res) => {
  const { maxAge: _maxAge, ...clearOptions } = getAuthCookieOptions();
  res.clearCookie(env.jwtCookieName, clearOptions);
};
