import mongoose from "mongoose";
import { z } from "zod";

const objectIdString = z
  .string()
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: "Invalid identifier format.",
  });

const optionalUrlSchema = z
  .string()
  .trim()
  .optional()
  .default("")
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "URL must be a valid http(s) URL." }
  );

export const adminManagersQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(""),
  status: z
    .enum(["all", "active", "pending", "inactive"])
    .optional()
    .default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const updateManagerStatusSchema = z
  .object({
    status: z.enum(["active", "inactive", "pending"]),
  })
  .strict();

export const assignManagerStoreSchema = z
  .object({
    storeId: z.union([objectIdString, z.null()]),
    activate: z.boolean().optional().default(false),
  })
  .strict();

export const adminStoresQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(""),
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

const storeAddressSchema = z
  .object({
    street: z.string().trim().max(160).optional().default(""),
    area: z.string().trim().max(100).optional().default(""),
    city: z.string().trim().max(100).optional().default(""),
    postalCode: z.string().trim().max(20).optional().default(""),
    country: z.string().trim().max(80).optional().default("Bangladesh"),
  })
  .optional()
  .default({});

const storeContactSchema = z
  .object({
    phone: z.string().trim().max(30).optional().default(""),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .optional()
      .default("")
      .refine((val) => !val || /^\S+@\S+\.\S+$/.test(val), {
        message: "Please provide a valid store contact email.",
      }),
  })
  .optional()
  .default({});

export const createStoreSchema = z
  .object({
    name: z
      .string({ required_error: "Store name is required" })
      .trim()
      .min(2, "Store name must be at least 2 characters")
      .max(120, "Store name cannot exceed 120 characters"),
    description: z.string().trim().max(1000).optional().default(""),
    logo: optionalUrlSchema,
    address: storeAddressSchema,
    contact: storeContactSchema,
    managerId: z.union([objectIdString, z.null()]).optional().default(null),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

export const updateStoreSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Store name must be at least 2 characters")
      .max(120, "Store name cannot exceed 120 characters")
      .optional(),
    description: z.string().trim().max(1000).optional(),
    logo: optionalUrlSchema.optional(),
    address: storeAddressSchema.optional(),
    contact: storeContactSchema.optional(),
    managerId: z.union([objectIdString, z.null()]).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const updateStoreStatusSchema = z
  .object({
    isActive: z.boolean({ required_error: "isActive boolean is required" }),
  })
  .strict();

export const adminTransactionsQuerySchema = z.object({
  status: z
    .enum([
      "all",
      "initiated",
      "pending",
      "paid",
      "failed",
      "cancelled",
      "refunded",
    ])
    .optional()
    .default("all"),
  method: z.enum(["all", "sslcommerz", "cod"]).optional().default("all"),
  search: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const updateAdminProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name cannot exceed 100 characters")
      .optional(),
    photoURL: optionalUrlSchema.optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.photoURL !== undefined, {
    message: "At least one updatable profile field (name or photoURL) is required.",
  });
