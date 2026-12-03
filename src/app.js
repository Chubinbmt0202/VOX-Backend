require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { prisma } = require("./shared/config/database");
const authRoutes = require("./modules/auth/auth.routes");
const metaRoutes = require("./modules/meta/meta.routes");
const shopeeRoutes = require("./modules/shopee/shopee.routes");
const threadsAnalyticsRoutes = require("./modules/threadsAnalytics/threadsAnalytics.routes");
const threadsScraperRoutes = require("./modules/threadsAnalytics/threadsScraper.routes");

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  morgan((tokens, request, response) =>
    [
      tokens.method(request, response),
      request.path,
      tokens.status(request, response),
      `${tokens["response-time"](request, response)} ms`,
    ].join(" "),
  ),
);

app.use("/api/auth", authRoutes);
app.use("/api/meta", metaRoutes);
app.use("/api/shopee", shopeeRoutes);
app.use("/api/threads-scraper", threadsScraperRoutes);
app.use("/api/threads-analysis", threadsAnalyticsRoutes);

app.get("/health", (_request, response) => {
  response.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

app.get("/health/database", async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.json({
      status: "ok",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Database health check failed:", error);
    response.status(503).json({
      status: "error",
      database: "disconnected",
      message: "Unable to connect to the database",
      timestamp: new Date().toISOString(),
    });
  }
});

app.use((_request, _response, next) => {
  const error = new Error("Route not found");
  error.status = 404;
  next(error);
});

app.use((error, _request, response, _next) => {
  const status = error.status || 500;

  response.status(status).json({
    error: {
      message: status === 500 ? "Internal server error" : error.message,
    },
  });
});

module.exports = app;
