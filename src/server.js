const app = require("./app");
const { prisma } = require("./shared/config/database");

const port = Number(process.env.PORT) || 3000;

function startServer() {
  const server = app.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
  });

  const shutdown = (signal) => {
    console.log(`${signal} received. Shutting down...`);
    server.close(async (error) => {
      if (error) {
        console.error("Failed to close HTTP server:", error);
        process.exitCode = 1;
      }

      try {
        await prisma.$disconnect();
      } catch (disconnectError) {
        console.error("Failed to disconnect from database:", disconnectError);
        process.exitCode = 1;
      }
    });
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

startServer();
