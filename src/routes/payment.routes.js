import { Router } from "express";
import {
  getCheckoutGroupPaymentStatus,
  getCustomerPaymentHistory,
  handleSslcommerzCancelRedirect,
  handleSslcommerzFailRedirect,
  handleSslcommerzIpn,
  handleSslcommerzSuccessRedirect,
  postInitiateSslcommerz,
  postSelectCod,
} from "../controllers/payment.controller.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
} from "../middlewares/auth.middleware.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";
import { authRateLimiter } from "../middlewares/rateLimit.middleware.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.middleware.js";
import {
  checkoutGroupBodySchema,
  checkoutGroupParamSchema,
  customerPaymentsQuerySchema,
  sslcommerzCallbackPayloadSchema,
} from "../validators/payment.validator.js";

const router = Router();

// Customer-protected payment routes
router.post(
  "/sslcommerz/initiate",
  requireDatabase,
  authRateLimiter,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer"),
  validateBody(checkoutGroupBodySchema),
  postInitiateSslcommerz
);

router.post(
  "/cod/confirm",
  requireDatabase,
  authRateLimiter,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer"),
  validateBody(checkoutGroupBodySchema),
  postSelectCod
);

router.get(
  "/status/:checkoutGroupId",
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer"),
  validateParams(checkoutGroupParamSchema),
  getCheckoutGroupPaymentStatus
);

router.get(
  "/my",
  requireDatabase,
  authenticate,
  requireActiveAccount,
  authorizeRoles("customer"),
  validateQuery(customerPaymentsQuerySchema),
  getCustomerPaymentHistory
);

// Public SSLCommerz provider callbacks & IPN (verified server-side against SSLCommerz validation API)
router.post(
  "/sslcommerz/success",
  requireDatabase,
  validateBody(sslcommerzCallbackPayloadSchema),
  handleSslcommerzSuccessRedirect
);
router.get("/sslcommerz/success", requireDatabase, handleSslcommerzSuccessRedirect);

router.post(
  "/sslcommerz/fail",
  requireDatabase,
  validateBody(sslcommerzCallbackPayloadSchema),
  handleSslcommerzFailRedirect
);
router.get("/sslcommerz/fail", requireDatabase, handleSslcommerzFailRedirect);

router.post(
  "/sslcommerz/cancel",
  requireDatabase,
  validateBody(sslcommerzCallbackPayloadSchema),
  handleSslcommerzCancelRedirect
);
router.get("/sslcommerz/cancel", requireDatabase, handleSslcommerzCancelRedirect);

router.post(
  "/sslcommerz/ipn",
  requireDatabase,
  validateBody(sslcommerzCallbackPayloadSchema),
  handleSslcommerzIpn
);

export default router;
