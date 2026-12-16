import { fileURLToPath } from "node:url";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { hashPassword } from "../utils/password.js";
import { passwordSchema } from "../validators/auth.validator.js";

/**
 * Provisions the initial Admin user from server environment variables.
 * Prevents duplicate Admin creation if an admin account or matching email already exists.
 */
export const seedInitialAdmin = async ({
  name = env.adminSeedName,
  email = env.adminSeedEmail,
  password = env.adminSeedPassword,
} = {}) => {
  const normalizedEmail = (email || "").trim().toLowerCase();

  if (!normalizedEmail || !password) {
    throw new Error(
      "ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD must be configured in server/.env."
    );
  }

  passwordSchema.parse(password);

  const existingByEmail = await User.findOne({ email: normalizedEmail });
  if (existingByEmail) {
    if (existingByEmail.role === "admin") {
      return {
        created: false,
        reason: "Admin account already exists for this email.",
        admin: existingByEmail.toSafeObject(),
      };
    }
    throw new Error(
      `Cannot seed Admin: email ${normalizedEmail} is already used by a ${existingByEmail.role} account.`
    );
  }

  const existingAdmin = await User.findOne({ role: "admin" });
  if (existingAdmin) {
    return {
      created: false,
      reason: "An Admin account already exists in the database.",
      admin: existingAdmin.toSafeObject(),
    };
  }

  const passwordHash = await hashPassword(password);
  const admin = await User.create({
    name: name || "GreenBasket Admin",
    email: normalizedEmail,
    passwordHash,
    role: "admin",
    status: "active",
    assignedStore: null,
    authProviders: ["local"],
  });

  return {
    created: true,
    admin: admin.toSafeObject(),
  };
};

const runCli = async () => {
  try {
    const dbResult = await connectDatabase();
    if (!dbResult.connected) {
      throw new Error(dbResult.reason || "Failed to connect to MongoDB.");
    }

    const result = await seedInitialAdmin();
    if (result.created) {
      console.log(
        `[seed:admin] Created initial Admin account (${result.admin.email}).`
      );
    } else {
      console.log(`[seed:admin] Skipped: ${result.reason}`);
    }
  } catch (error) {
    console.error("[seed:admin] Error:", error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
};

const isDirectExecution =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  runCli();
}
