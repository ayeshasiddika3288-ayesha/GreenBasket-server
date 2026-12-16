import { Router } from "express";
import { getStoreById, getStores } from "../controllers/catalog.controller.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import { validateParams } from "../middlewares/validate.middleware.js";
import { objectIdParamSchema } from "../validators/catalog.validator.js";

const router = Router();

router.get("/", requireDatabase, getStores);

router.get(
  "/:id",
  requireDatabase,
  validateParams(objectIdParamSchema),
  getStoreById
);

export default router;
