import { z } from "zod";

export const PASSWORD_REGEX_UPPER = /[A-Z]/;
export const PASSWORD_REGEX_LOWER = /[a-z]/;

export const passwordSchema = z
  .string({ required_error: "Password is required" })
  .min(6, "Password must be at least 6 characters long")
  .max(128, "Password cannot exceed 128 characters")
  .regex(
    PASSWORD_REGEX_UPPER,
    "Password must contain at least one uppercase letter"
  )
  .regex(
    PASSWORD_REGEX_LOWER,
    "Password must contain at least one lowercase letter"
  );

const optionalPhotoUrlSchema = z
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
    { message: "Photo URL must be a valid http(s) URL" }
  );

export const registerSchema = z.object({
  name: z
    .string({ required_error: "Name is required" })
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name cannot exceed 100 characters"),
  email: z
    .string({ required_error: "Email is required" })
    .trim()
    .toLowerCase()
    .email("Please provide a valid email address"),
  photoURL: optionalPhotoUrlSchema,
  password: passwordSchema,
  role: z
    .enum(["customer", "store_manager"], {
      errorMap: () => ({
        message:
          "Invalid role selection. Public registration only allows customer or store_manager.",
      }),
    })
    .optional()
    .default("customer"),
});

export const loginSchema = z.object({
  email: z
    .string({ required_error: "Email is required" })
    .trim()
    .toLowerCase()
    .email("Please provide a valid email address"),
  password: z
    .string({ required_error: "Password is required" })
    .min(1, "Password is required"),
});

export const googleAuthSchema = z.object({
  idToken: z
    .string({ required_error: "Google ID token is required" })
    .trim()
    .min(10, "Invalid Google ID token"),
});
