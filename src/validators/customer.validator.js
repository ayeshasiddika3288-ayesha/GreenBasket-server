import { z } from "zod";
import { ORDER_STATUSES } from "../models/Order.js";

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

export const checkoutSchema = z
  .object({
    recipientName: z
      .string({ required_error: "Recipient name is required" })
      .trim()
      .min(2, "Recipient name must be at least 2 characters")
      .max(100, "Recipient name cannot exceed 100 characters"),
    contactNumber: z
      .string({ required_error: "Contact number is required" })
      .trim()
      .min(6, "Please provide a valid contact phone number")
      .max(25, "Contact number cannot exceed 25 characters"),
    deliveryAddress: z
      .string({ required_error: "Delivery address is required" })
      .trim()
      .min(8, "Please provide a complete delivery address")
      .max(400, "Delivery address cannot exceed 400 characters"),
    postcode: z
      .string({ required_error: "Postcode is required" })
      .trim()
      .regex(/^[A-Za-z0-9\s-]{3,12}$/, "Please provide a valid postcode (e.g. 1205)"),
    deliveryNotes: z
      .string()
      .trim()
      .max(300, "Delivery instructions cannot exceed 300 characters")
      .optional()
      .default(""),
    idempotencyKey: z
      .string()
      .trim()
      .min(8, "Idempotency key must be at least 8 characters")
      .max(100, "Idempotency key cannot exceed 100 characters")
      .optional(),
  })
  .strict();

export const customerOrdersQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(""),
  status: z
    .enum(["all", ...ORDER_STATUSES])
    .optional()
    .default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const updateCustomerProfileFieldsSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name cannot exceed 100 characters")
      .optional(),
    photoURL: optionalUrlSchema.optional(),
  })
  .strict();

export const updateCustomerProfileSchema = updateCustomerProfileFieldsSchema.refine(
  (data) => data.name !== undefined || data.photoURL !== undefined,
  {
    message: "At least one updatable field (name or photoURL) is required.",
  }
);
