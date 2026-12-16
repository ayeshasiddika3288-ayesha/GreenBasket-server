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

const nullablePriceSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? value : parsed;
}, z.number().finite().min(0, "Discount price cannot be negative").nullable());

const optionalBooleanSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === "true" || value === true) return true;
  if (value === "false" || value === false) return false;
  return value;
}, z.boolean().optional());

export const managerProductsQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(""),
  category: z.string().trim().max(100).optional().default(""),
  availability: z
    .enum(["all", "in_stock", "low_stock", "out_of_stock"])
    .optional()
    .default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const createManagerProductSchema = z
  .object({
    name: z
      .string({ required_error: "Product name is required" })
      .trim()
      .min(2, "Product name must be at least 2 characters")
      .max(150, "Product name cannot exceed 150 characters"),
    description: z
      .string({ required_error: "Product description is required" })
      .trim()
      .min(5, "Description must be at least 5 characters")
      .max(2000, "Description cannot exceed 2000 characters"),
    category: objectIdString,
    unit: z
      .string({ required_error: "Product unit is required" })
      .trim()
      .min(1, "Unit is required")
      .max(40, "Unit cannot exceed 40 characters"),
    regularPrice: z.coerce
      .number({ required_error: "Regular price is required" })
      .finite()
      .min(0, "Regular price cannot be negative"),
    discountPrice: nullablePriceSchema.optional().default(null),
    stockQuantity: z.coerce
      .number({ required_error: "Stock quantity is required" })
      .int("Stock quantity must be a whole number")
      .min(0, "Stock quantity cannot be negative"),
    isAvailable: optionalBooleanSchema,
  })
  .strict()
  .refine(
    (data) =>
      data.discountPrice === null ||
      data.discountPrice === undefined ||
      data.discountPrice <= data.regularPrice,
    {
      message: "Discount price cannot exceed regular price.",
      path: ["discountPrice"],
    }
  );

export const updateManagerProductSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Product name must be at least 2 characters")
      .max(150, "Product name cannot exceed 150 characters")
      .optional(),
    description: z
      .string()
      .trim()
      .min(5, "Description must be at least 5 characters")
      .max(2000, "Description cannot exceed 2000 characters")
      .optional(),
    category: objectIdString.optional(),
    unit: z
      .string()
      .trim()
      .min(1, "Unit is required")
      .max(40, "Unit cannot exceed 40 characters")
      .optional(),
    regularPrice: z.coerce
      .number()
      .finite()
      .min(0, "Regular price cannot be negative")
      .optional(),
    discountPrice: nullablePriceSchema.optional(),
    stockQuantity: z.coerce
      .number()
      .int("Stock quantity must be a whole number")
      .min(0, "Stock quantity cannot be negative")
      .optional(),
    isAvailable: optionalBooleanSchema,
  })
  .strict();

export const updateProductStockSchema = z
  .object({
    stockQuantity: z.coerce
      .number({ required_error: "Stock quantity is required" })
      .int("Stock quantity must be a whole number")
      .min(0, "Stock quantity cannot be negative"),
    isAvailable: z.boolean().optional(),
  })
  .strict();

export const updateManagerStoreSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Store name must be at least 2 characters")
      .max(120, "Store name cannot exceed 120 characters")
      .optional(),
    description: z.string().trim().max(1000).optional(),
    logo: optionalUrlSchema.optional(),
    address: z
      .object({
        street: z.string().trim().max(160).optional(),
        area: z.string().trim().max(100).optional(),
        city: z.string().trim().max(100).optional(),
        postalCode: z.string().trim().max(20).optional(),
        country: z.string().trim().max(80).optional(),
      })
      .strict()
      .optional(),
    contact: z
      .object({
        phone: z.string().trim().max(30).optional(),
        email: z
          .string()
          .trim()
          .toLowerCase()
          .optional()
          .refine((val) => !val || /^\S+@\S+\.\S+$/.test(val), {
            message: "Please provide a valid store contact email.",
          }),
      })
      .strict()
      .optional(),
  })
  .strict();

export const managerOrdersQuerySchema = z.object({
  status: z
    .enum([
      "all",
      "pending",
      "confirmed",
      "cancelled",
      "ready_for_delivery",
      "out_for_delivery",
      "delivered",
    ])
    .optional()
    .default("all"),
  search: z.string().trim().max(100).optional().default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const updateManagerOrderStatusSchema = z
  .object({
    orderStatus: z.enum([
      "confirmed",
      "cancelled",
      "ready_for_delivery",
      "out_for_delivery",
      "delivered",
    ]),
  })
  .strict();

export const updateManagerProfileSchema = z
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
    message: "At least one updatable field (name or photoURL) is required.",
  });
