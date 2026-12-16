import dotenv from "dotenv";

dotenv.config();

const parsePort = (value, fallback) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) || parsed <= 0 ? fallback : parsed;
};

const parseBoolean = (value, fallback = false) => {
  if (value === undefined) return fallback;
  return String(value).toLowerCase() === "true";
};

export const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: parsePort(process.env.PORT, 5000),
  clientUrl: process.env.CLIENT_URL || "http://localhost:3000",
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
};
