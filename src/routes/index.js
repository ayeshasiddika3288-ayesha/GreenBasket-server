import { Router } from "express";
import adminRoutes from "./admin.routes.js";
import authRoutes from "./auth.routes.js";
import categoryRoutes from "./category.routes.js";
import healthRoutes from "./health.routes.js";
import managerRoutes from "./manager.routes.js";
import productRoutes from "./product.routes.js";
import storeRoutes from "./store.routes.js";

const router = Router();

router.use("/health", healthRoutes);
router.use("/auth", authRoutes);
router.use("/admin", adminRoutes);
router.use("/manager", managerRoutes);
router.use("/products", productRoutes);
router.use("/categories", categoryRoutes);
router.use("/stores", storeRoutes);

export default router;
