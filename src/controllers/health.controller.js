import { getDatabaseStatus } from "../config/db.js";
import { env } from "../config/env.js";
import { ApiResponse } from "../utils/ApiResponse.js";

/**
 * GET /api/health
 * Reports service availability, uptime, environment, and live database state.
 */
export const getHealthStatus = (_req, res) => {
  const database = getDatabaseStatus();

  res.status(200).json(
    new ApiResponse(200, "GreenBasket API is healthy", {
      service: "greenbasket-server",
      environment: env.nodeEnv,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database,
    })
  );
};
