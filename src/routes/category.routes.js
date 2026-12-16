import { Router } from "express";
import { getCategories } from "../controllers/catalog.controller.js";
import { requireDatabase } from "../middlewares/dbReady.middleware.js";

const router = Router();

router.get("/", requireDatabase, getCategories);

export default router;
