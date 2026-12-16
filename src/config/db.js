import mongoose from "mongoose";
import { env } from "./env.js";

const READY_STATE_LABELS = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

/**
 * Returns the live Mongoose connection state without assuming connectivity.
 */
export const getDatabaseStatus = () => {
  const readyState = mongoose.connection.readyState;
  return {
    state: READY_STATE_LABELS[readyState] || "unknown",
    readyState,
    configured: Boolean(env.mongodbUri),
  };
};

/**
 * Attempts to connect to MongoDB Atlas when MONGODB_URI is configured.
 * Leaves the server running in degraded DB-disconnected state if unconfigured or unreachable
 * during initial setup verification.
 */
export const connectDatabase = async () => {
  if (!env.mongodbUri) {
    console.warn(
      "[database] MONGODB_URI is not set. Database remains disconnected."
    );
    return { connected: false, reason: "MONGODB_URI not configured" };
  }

  try {
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 5000,
    });
    console.log(
      `[database] Connected to MongoDB (${mongoose.connection.host})`
    );
    return { connected: true };
  } catch (error) {
    console.error("[database] MongoDB connection failed:", error.message);
    return { connected: false, reason: error.message };
  }
};
