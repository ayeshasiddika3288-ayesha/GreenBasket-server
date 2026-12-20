import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverEnvPath = path.resolve(__dirname, "../../.env");

dotenv.config({ path: serverEnvPath, override: false });

const parsePort = (value, fallback) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) || parsed <= 0 ? fallback : parsed;
};

const parseBoolean = (value, fallback = false) => {
  if (value === undefined) return fallback;
  return String(value).toLowerCase() === "true";
};

export const normalizeOriginUrl = (value, fallback) =>
  (value || fallback).trim().replace(/\/+$/, "");

export const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: parsePort(process.env.PORT, 5000),
  serverUrl: normalizeOriginUrl(process.env.SERVER_URL, "http://localhost:5000"),
  clientUrl: normalizeOriginUrl(process.env.CLIENT_URL, "http://localhost:3000"),
  mongodbUri: (process.env.MONGODB_URI || "").trim(),
  jwtSecret: (process.env.JWT_SECRET || "").trim(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  jwtCookieName: process.env.JWT_COOKIE_NAME || "gb_access_token",
  cookieSecure: parseBoolean(
    process.env.COOKIE_SECURE,
    process.env.NODE_ENV === "production"
  ),
  googleClientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
  adminSeedName: (process.env.ADMIN_SEED_NAME || "GreenBasket Admin").trim(),
  adminSeedEmail: (process.env.ADMIN_SEED_EMAIL || "").trim().toLowerCase(),
  adminSeedPassword: process.env.ADMIN_SEED_PASSWORD || "",
  cloudinaryCloudName: (process.env.CLOUDINARY_CLOUD_NAME || "").trim(),
  cloudinaryApiKey: (process.env.CLOUDINARY_API_KEY || "").trim(),
  cloudinaryApiSecret: (process.env.CLOUDINARY_API_SECRET || "").trim(),
  cloudinaryFolder: (
    process.env.CLOUDINARY_FOLDER || "greenbasket/products"
  ).trim(),
  lowStockThreshold: parsePort(process.env.LOW_STOCK_THRESHOLD, 10),
  deliveryChargePerStore: (() => {
    const val = Number(process.env.DELIVERY_CHARGE_PER_STORE);
    return Number.isFinite(val) && val >= 0 ? val : 60;
  })(),
  freeDeliveryThreshold: (() => {
    const val = Number(process.env.FREE_DELIVERY_THRESHOLD);
    return Number.isFinite(val) && val >= 0 ? val : 1000;
  })(),
  sslcommerzStoreId: (process.env.SSLCOMMERZ_STORE_ID || "").trim(),
  sslcommerzStorePassword: (process.env.SSLCOMMERZ_STORE_PASSWORD || "").trim(),
  sslcommerzIsLive: parseBoolean(process.env.SSLCOMMERZ_IS_LIVE, false),
  sslcommerzSuccessUrl: (process.env.SSLCOMMERZ_SUCCESS_URL || "").trim(),
  sslcommerzFailUrl: (process.env.SSLCOMMERZ_FAIL_URL || "").trim(),
  sslcommerzCancelUrl: (process.env.SSLCOMMERZ_CANCEL_URL || "").trim(),
  sslcommerzIpnUrl: (process.env.SSLCOMMERZ_IPN_URL || "").trim(),
  geminiApiKey: (process.env.GEMINI_API_KEY || "").trim(),
  geminiModel: (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim(),
  geminiMaxOutputTokens: parsePort(process.env.GEMINI_MAX_OUTPUT_TOKENS, 1024),
  geminiTemperature: (() => {
    const val = Number(process.env.GEMINI_TEMPERATURE);
    return Number.isFinite(val) && val >= 0 && val <= 2 ? val : 0.4;
  })(),
  geminiTimeoutMs: parsePort(process.env.GEMINI_TIMEOUT_MS, 20000),
};
