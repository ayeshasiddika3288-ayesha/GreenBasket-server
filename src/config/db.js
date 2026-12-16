import mongoose from "mongoose";
import { env } from "./env.js";

const READY_STATE_LABELS = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

let listenersRegistered = false;

const sanitizeMongoError = (message = "") =>
  message.replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, "mongodb$1://<redacted>@");

const registerConnectionListeners = () => {
  if (listenersRegistered) return;
  listenersRegistered = true;

  mongoose.connection.on("connected", () => {
    console.log(
      `[database] MongoDB connected (${mongoose.connection.host || "cluster"})`
    );
  });

  mongoose.connection.on("error", (err) => {
    console.error(
      "[database] MongoDB connection error:",
      sanitizeMongoError(err?.message || "Unknown database error")
    );
  });

  mongoose.connection.on("disconnected", () => {
    console.warn("[database] MongoDB disconnected");
  });
};

/**
 * Returns the live Mongoose connection status without assuming connectivity.
 */
export const getDatabaseStatus = () => {
  const readyState = mongoose.connection.readyState;
  return {
    state: READY_STATE_LABELS[readyState] || "unknown",
    readyState,
    configured: Boolean(env.mongodbUri),
  };
};

export const isDatabaseConnected = () => mongoose.connection.readyState === 1;

/**
 * Connects to MongoDB Atlas when MONGODB_URI is configured.
 * Handles invalid/missing URIs and unreachable clusters gracefully without
 * exposing database credentials.
 */
export const connectDatabase = async (uriOverride) => {
  const uri = (uriOverride ?? env.mongodbUri).trim();
  registerConnectionListeners();

  if (!uri) {
    console.warn(
      "[database] MONGODB_URI is not set. Database remains disconnected."
    );
    return { connected: false, reason: "MONGODB_URI not configured" };
  }

  if (mongoose.connection.readyState === 1) {
    return { connected: true };
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    return { connected: true };
  } catch (error) {
    const safeMessage = sanitizeMongoError(error?.message || "Connection failed");
    console.error("[database] MongoDB connection failed:", safeMessage);
    return { connected: false, reason: safeMessage };
  }
};

export const disconnectDatabase = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};
