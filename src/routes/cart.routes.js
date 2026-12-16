import { Router } from "express";
import {
  deleteCart,
  deleteCartItem,
  getCart,
  patchCartItem,
  postCartItem,
} from "../controllers/cart.controller.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import {
  validateBody,
  validateParams,
} from "../middlewares/validate.middleware.js";
import {
  addCartItemSchema,
  cartProductParamSchema,
  updateCartItemSchema,
} from "../validators/cart.validator.js";

const router = Router();

router.use(
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer")
);

router.get("/", getCart);
router.post("/items", validateBody(addCartItemSchema), postCartItem);
router.patch(
  "/items/:productId",
  validateParams(cartProductParamSchema),
  validateBody(updateCartItemSchema),
  patchCartItem
);
router.delete(
  "/items/:productId",
  validateParams(cartProductParamSchema),
  deleteCartItem
);
router.delete("/", deleteCart);

export default router;
