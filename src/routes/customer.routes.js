import { Router } from "express";
import {
  getOrderById,
  getOrders,
  getOverview,
  getProfile,
  patchCancelOrder,
  patchProfile,
  postCheckout,
} from "../controllers/customer.controller.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import { uploadSingleProfilePhoto } from "../middlewares/upload.middleware.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.middleware.js";
import { objectIdParamSchema } from "../validators/catalog.validator.js";
import {
  checkoutSchema,
  customerOrdersQuerySchema,
  updateCustomerProfileFieldsSchema,
} from "../validators/customer.validator.js";

const router = Router();

router.use(
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer")
);

router.get("/overview", getOverview);
router.post("/checkout", validateBody(checkoutSchema), postCheckout);
router.get("/orders", validateQuery(customerOrdersQuerySchema), getOrders);
router.get(
  "/orders/:id",
  validateParams(objectIdParamSchema),
  getOrderById
);
router.patch(
  "/orders/:id/cancel",
  validateParams(objectIdParamSchema),
  patchCancelOrder
);
router.get("/profile", getProfile);
router.patch(
  "/profile",
  uploadSingleProfilePhoto,
  validateBody(updateCustomerProfileFieldsSchema),
  patchProfile
);

export default router;
