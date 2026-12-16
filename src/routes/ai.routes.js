import { Router } from "express";
import { postGroceryAssistant } from "../controllers/ai.controller.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import { aiAssistantRateLimiter } from "../middlewares/rateLimit.middleware.js";
import { validateBody } from "../middlewares/validate.middleware.js";
import { groceryAssistantRequestSchema } from "../validators/ai.validator.js";

const router = Router();

router.post(
  "/grocery-assistant",
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer"),
  aiAssistantRateLimiter,
  validateBody(groceryAssistantRequestSchema),
  postGroceryAssistant
);

export default router;
