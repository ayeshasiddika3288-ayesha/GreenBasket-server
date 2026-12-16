import { z } from "zod";
import {
  PAYMENT_GATEWAY_METHODS,
  TRANSACTION_STATUSES,
} from "../models/Payment.js";

export const checkoutGroupBodySchema = z
  .object({
    checkoutGroupId: z
      .string({ required_error: "checkoutGroupId is required" })
      .trim()
      .min(6, "Invalid checkout group ID")
      .max(80, "Invalid checkout group ID"),
  })
  .strict();

export const checkoutGroupParamSchema = z.object({
  checkoutGroupId: z
    .string({ required_error: "checkoutGroupId is required" })
    .trim()
    .min(6, "Invalid checkout group ID")
    .max(80, "Invalid checkout group ID"),
});

export const customerPaymentsQuerySchema = z.object({
  status: z
    .enum(["all", ...TRANSACTION_STATUSES])
    .optional()
    .default("all"),
  method: z
    .enum(["all", ...PAYMENT_GATEWAY_METHODS])
    .optional()
    .default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const sslcommerzCallbackPayloadSchema = z
  .object({
    tran_id: z.string().trim().min(4).max(120).optional(),
    val_id: z.string().trim().max(150).optional(),
    status: z.string().trim().max(40).optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    currency: z.string().trim().max(10).optional(),
    value_a: z.string().trim().max(100).optional(),
    error: z.string().trim().max(300).optional(),
    failedreason: z.string().trim().max(300).optional(),
  })
  .passthrough();
