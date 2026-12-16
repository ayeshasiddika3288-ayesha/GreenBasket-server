import { Router } from "express";
import {
  getFeaturedProducts,
  getOfferProducts,
  getProductById,
  getProducts,
} from "../controllers/catalog.controller.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import {
  validateParams,
  validateQuery,
} from "../middlewares/validate.middleware.js";
import {
  featuredLimitQuerySchema,
  objectIdParamSchema,
  offersLimitQuerySchema,
  productsQuerySchema,
} from "../validators/catalog.validator.js";

const router = Router();

router.get(
  "/",
  requireDatabase,
  validateQuery(productsQuerySchema),
  getProducts
);

router.get(
  "/featured",
  requireDatabase,
  validateQuery(featuredLimitQuerySchema),
  getFeaturedProducts
);

router.get(
  "/offers",
  requireDatabase,
  validateQuery(offersLimitQuerySchema),
  getOfferProducts
);

router.get(
  "/:id",
  requireDatabase,
  validateParams(objectIdParamSchema),
  getProductById
);

export default router;
