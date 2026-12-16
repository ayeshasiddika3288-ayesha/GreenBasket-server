import { Router } from "express";
import {
  getOverview,
  getProfile,
  getStoreManagers,
  getStores,
  getTransactions,
  patchProfile,
  patchStore,
  patchStoreManagerAssignment,
  patchStoreManagerStatus,
  patchStoreStatus,
  postStore,
} from "../controllers/admin.controller.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.middleware.js";
import {
  adminManagersQuerySchema,
  adminStoresQuerySchema,
  adminTransactionsQuerySchema,
  assignManagerStoreSchema,
  createStoreSchema,
  updateAdminProfileSchema,
  updateManagerStatusSchema,
  updateStoreSchema,
  updateStoreStatusSchema,
} from "../validators/admin.validator.js";
import { objectIdParamSchema } from "../validators/catalog.validator.js";

const router = Router();

router.use(
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("admin")
);

router.get("/overview", getOverview);

router.get(
  "/store-managers",
  validateQuery(adminManagersQuerySchema),
  getStoreManagers
);

router.patch(
  "/store-managers/:id/status",
  validateParams(objectIdParamSchema),
  validateBody(updateManagerStatusSchema),
  patchStoreManagerStatus
);

router.patch(
  "/store-managers/:id/assign-store",
  validateParams(objectIdParamSchema),
  validateBody(assignManagerStoreSchema),
  patchStoreManagerAssignment
);

router.get("/stores", validateQuery(adminStoresQuerySchema), getStores);

router.post("/stores", validateBody(createStoreSchema), postStore);

router.patch(
  "/stores/:id",
  validateParams(objectIdParamSchema),
  validateBody(updateStoreSchema),
  patchStore
);

router.patch(
  "/stores/:id/status",
  validateParams(objectIdParamSchema),
  validateBody(updateStoreStatusSchema),
  patchStoreStatus
);

router.get(
  "/transactions",
  validateQuery(adminTransactionsQuerySchema),
  getTransactions
);

router.get("/profile", getProfile);

router.patch("/profile", validateBody(updateAdminProfileSchema), patchProfile);

export default router;
