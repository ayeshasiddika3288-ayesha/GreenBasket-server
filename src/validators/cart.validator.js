import mongoose from "mongoose";
import { z } from "zod";

const objectIdString = z
  .string({ required_error: "Product ID is required" })
  .trim()
  .refine((val) => mongoose.Types.ObjectId.isValid(val), {
    message: "Invalid product identifier format.",
  });

export const addCartItemSchema = z
  .object({
    productId: objectIdString,
    quantity: z.coerce
      .number()
      .int("Quantity must be a whole number")
      .min(1, "Quantity must be at least 1")
      .max(99, "Quantity cannot exceed 99")
      .optional()
      .default(1),
  })
  .strict();

export const updateCartItemSchema = z
  .object({
    quantity: z.coerce
      .number({ required_error: "Quantity is required" })
      .int("Quantity must be a whole number")
      .min(1, "Quantity must be at least 1")
      .max(99, "Quantity cannot exceed 99"),
  })
  .strict();

export const cartProductParamSchema = z.object({
  productId: objectIdString,
});
