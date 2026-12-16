import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

let cachedClient = null;

const getGoogleClient = () => {
  if (!env.googleClientId) {
    throw new ApiError(
      503,
      "Google authentication is not configured. Please set GOOGLE_CLIENT_ID on the server."
    );
  }
  if (!cachedClient) {
    cachedClient = new OAuth2Client(env.googleClientId);
  }
  return cachedClient;
};

/**
 * Verifies a Google ID token server-side and returns normalized profile claims.
 */
export const verifyGoogleIdToken = async (idToken) => {
  const client = getGoogleClient();

  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: env.googleClientId,
    });
    const payload = ticket.getPayload();

    if (!payload || !payload.sub || !payload.email) {
      throw new ApiError(401, "Invalid Google token payload.");
    }

    if (!payload.email_verified) {
      throw new ApiError(
        401,
        "Google account email must be verified to sign in."
      );
    }

    return {
      googleId: payload.sub,
      email: payload.email.toLowerCase(),
      name: payload.name || payload.email.split("@")[0],
      photoURL: payload.picture || "",
    };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(401, "Failed to verify Google authentication token.");
  }
};
