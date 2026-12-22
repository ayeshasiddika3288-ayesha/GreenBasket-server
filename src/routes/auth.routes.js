import { Router } from "express";
import {
  getCurrentUser,
  googleLogin,
  login,
  logout,
  register,
} from "../controllers/auth.controller.js";
import {
  authenticate,
  requireActiveAccount,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import { authRateLimiter } from "../middlewares/rateLimit.middleware.js";
import { uploadSingleProfilePhoto } from "../middlewares/upload.middleware.js";
import { validateBody } from "../middlewares/validate.middleware.js";
import {
  googleAuthSchema,
  loginSchema,
  registerSchema,
} from "../validators/auth.validator.js";

const router = Router();

router.post(
  "/register",
  requireDatabase,
  authRateLimiter,
  uploadSingleProfilePhoto,
  validateBody(registerSchema),
  register
);

router.post(
  "/login",
  requireDatabase,
  authRateLimiter,
  validateBody(loginSchema),
  login
);

router.post(
  "/google",
  requireDatabase,
  authRateLimiter,
  validateBody(googleAuthSchema),
  googleLogin
);

router.post("/logout", logout);

router.get("/me", requireDatabase, authenticate, requireActiveAccount, getCurrentUser);

export default router;
