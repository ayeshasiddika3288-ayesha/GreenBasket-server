import { Router } from "express";
import {
  getOrderById,
  getOrders,
  getOverview,
  getProductById,
  getProducts,
  getProfile,
  getStore,
  patchOrderCodCollected,
  patchOrderStatus,
  patchProduct,
  patchProductStock,
  patchProfile,
  patchStore,
  postProduct,
  removeProduct,
} from "../controllers/manager.controller.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
  requireAssignedStore,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import { uploadSingleProductImage } from "../middlewares/upload.middleware.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.middleware.js";
import { objectIdParamSchema } from "../validators/catalog.validator.js";
import {
  createManagerProductSchema,
  managerOrdersQuerySchema,
  managerProductsQuerySchema,
  updateManagerOrderStatusSchema,
  updateManagerProductSchema,
  updateManagerProfileSchema,
  updateManagerStoreSchema,
  updateProductStockSchema,
} from "../validators/manager.validator.js";

const router = Router();

router.use(
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("store_manager"),
  requireAssignedStore()
);

router.get("/overview", getOverview);

router.get("/store", getStore);
router.patch("/store", validateBody(updateManagerStoreSchema), patchStore);

router.get(
  "/products",
  validateQuery(managerProductsQuerySchema),
  getProducts
);
router.post(
  "/products",
  uploadSingleProductImage,
  validateBody(createManagerProductSchema),
  postProduct
);
router.get(
  "/products/:id",
  validateParams(objectIdParamSchema),
  getProductById
);
router.patch(
  "/products/:id",
  validateParams(objectIdParamSchema),
  uploadSingleProductImage,
  validateBody(updateManagerProductSchema),
  patchProduct
);
router.patch(
  "/products/:id/stock",
  validateParams(objectIdParamSchema),
  validateBody(updateProductStockSchema),
  patchProductStock
);
router.delete(
  "/products/:id",
  validateParams(objectIdParamSchema),
  removeProduct
);

router.get("/orders", validateQuery(managerOrdersQuerySchema), getOrders);
router.get(
  "/orders/:id",
  validateParams(objectIdParamSchema),
  getOrderById
);
router.patch(
  "/orders/:id/status",
  validateParams(objectIdParamSchema),
  validateBody(updateManagerOrderStatusSchema),
  patchOrderStatus
);
router.patch(
  "/orders/:id/cod-collected",
  validateParams(objectIdParamSchema),
  patchOrderCodCollected
);

router.get("/profile", getProfile);
router.patch("/profile", validateBody(updateManagerProfileSchema), patchProfile);

export default router;
