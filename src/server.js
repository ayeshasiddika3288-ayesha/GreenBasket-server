import app from "./app.js";
import { connectDatabase } from "./config/db.js";
import { env } from "./config/env.js";

const startServer = async () => {
  await connectDatabase();

  const server = app.listen(env.port, () => {
    console.log(
      `[server] GreenBasket API listening on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });

  const shutdown = (signal) => {
    console.log(`[server] Received ${signal}. Closing HTTP server...`);
    server.close(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
};

startServer();
