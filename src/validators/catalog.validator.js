import mongoose from "mongoose";
import { z } from "zod";

export const PRODUCT_SORT_OPTIONS = [
  "newest",
  "price_asc",
  "price_desc",
  "discount_desc",
  "name_asc",
];

export const AVAILABILITY_OPTIONS = ["all", "in_stock", "out_of_stock"];

const optionalPositiveNumber = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? value : parsed;
}, z.number().finite().min(0, "Price filter cannot be negative").optional());

const optionalBoolean = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === "true" || value === true) return true;
  if (value === "false" || value === false) return false;
  return value;
}, z.boolean().optional());

export const objectIdParamSchema = z.object({
  id: z
    .string()
    .trim()
    .refine((value) => mongoose.Types.ObjectId.isValid(value), {
      message: "Invalid resource identifier format.",
    }),
});

export const productsQuerySchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(100, "Search query cannot exceed 100 characters")
      .optional()
      .default(""),
    category: z.string().trim().max(100).optional().default(""),
    store: z.string().trim().max(100).optional().default(""),
    minPrice: optionalPositiveNumber,
    maxPrice: optionalPositiveNumber,
    availability: z
      .enum(AVAILABILITY_OPTIONS)
      .optional()
      .default("all"),
    onOffer: optionalBoolean.default(false),
    sort: z.enum(PRODUCT_SORT_OPTIONS).optional().default("newest"),
    page: z.coerce
      .number()
      .int("Page must be a whole number")
      .min(1, "Page must be at least 1")
      .optional()
      .default(1),
    limit: z.coerce
      .number()
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(48, "Limit cannot exceed 48")
      .optional()
      .default(12),
  })
  .refine(
    (data) =>
      data.minPrice === undefined ||
      data.maxPrice === undefined ||
      data.minPrice <= data.maxPrice,
    {
      message: "minPrice cannot be greater than maxPrice",
      path: ["minPrice"],
    }
  );

export const featuredLimitQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .default(8),
});

export const offersLimitQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .default(6),
});
