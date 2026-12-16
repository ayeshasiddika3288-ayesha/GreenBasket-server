import { z } from "zod";

export const MAX_AI_MESSAGE_LENGTH = 1000;
export const MAX_AI_HISTORY_MESSAGES = 8;
export const MAX_AI_HISTORY_TOTAL_CHARS = 4000;

export const aiHistoryItemSchema = z
  .object({
    role: z.enum(["user", "assistant"], {
      errorMap: () => ({
        message: "History message role must be user or assistant.",
      }),
    }),
    content: z
      .string({ required_error: "History message content is required" })
      .trim()
      .min(1, "History message cannot be empty")
      .max(800, "History message cannot exceed 800 characters"),
  })
  .strict();

export const aiPreferencesSchema = z
  .object({
    budget: z.coerce
      .number()
      .finite()
      .positive("Budget must be positive")
      .max(1000000, "Budget exceeds maximum allowed limit")
      .optional(),
    dietary: z
      .string()
      .trim()
      .max(80, "Dietary preference cannot exceed 80 characters")
      .optional(),
    householdSize: z.coerce
      .number()
      .int("Household size must be a whole number")
      .min(1, "Household size must be at least 1")
      .max(20, "Household size cannot exceed 20")
      .optional(),
    durationDays: z.coerce
      .number()
      .int("Duration must be a whole number")
      .min(1, "Duration must be at least 1 day")
      .max(30, "Duration cannot exceed 30 days")
      .optional(),
  })
  .strict()
  .optional();

export const groceryAssistantRequestSchema = z
  .object({
    message: z
      .string({ required_error: "Message is required" })
      .trim()
      .min(2, "Please enter at least 2 characters.")
      .max(
        MAX_AI_MESSAGE_LENGTH,
        `Message cannot exceed ${MAX_AI_MESSAGE_LENGTH} characters.`
      ),
    history: z
      .array(aiHistoryItemSchema)
      .max(
        MAX_AI_HISTORY_MESSAGES,
        `Conversation history cannot exceed ${MAX_AI_HISTORY_MESSAGES} messages.`
      )
      .optional()
      .default([])
      .refine(
        (items) =>
          items.reduce((sum, item) => sum + item.content.length, 0) <=
          MAX_AI_HISTORY_TOTAL_CHARS,
        {
          message: `Total conversation history length cannot exceed ${MAX_AI_HISTORY_TOTAL_CHARS} characters.`,
        }
      ),
    preferences: aiPreferencesSchema,
  })
  .strict();
