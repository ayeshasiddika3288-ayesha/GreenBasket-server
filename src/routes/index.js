import { Router } from "express";
import adminRoutes from "./admin.routes.js";
import aiRoutes from "./ai.routes.js";
import authRoutes from "./auth.routes.js";
import cartRoutes from "./cart.routes.js";
import categoryRoutes from "./category.routes.js";
import customerRoutes from "./customer.routes.js";
import healthRoutes from "./health.routes.js";
import managerRoutes from "./manager.routes.js";
import paymentRoutes from "./payment.routes.js";
import productRoutes from "./product.routes.js";
import storeRoutes from "./store.routes.js";

const router = Router();

router.use("/health", healthRoutes);
router.use("/auth", authRoutes);
router.use("/admin", adminRoutes);
router.use("/manager", managerRoutes);
router.use("/cart", cartRoutes);
router.use("/customer", customerRoutes);
router.use("/payments", paymentRoutes);
router.use("/ai", aiRoutes);
router.use("/products", productRoutes);
router.use("/categories", categoryRoutes);
router.use("/stores", storeRoutes);

export default router;
