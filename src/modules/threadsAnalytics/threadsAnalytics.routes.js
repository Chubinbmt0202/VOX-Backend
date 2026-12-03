const express = require("express");
const { authenticate } = require("../../shared/middleware/authenticate");
const {
  analyzePost,
  analyzeUser,
  ThreadsAnalyticsError,
} = require("./threadsAnalytics.service");
const { ThreadsScraperError } = require("./threadsScraper.service");

const router = express.Router();

function readQueryString(value, name, required) {
  if (typeof value !== "string" || value.length > 2048 || !value.trim()) {
    if (required) {
      throw new ThreadsAnalyticsError(400, `Query parameter '${name}' is required.`);
    }
    return undefined;
  }

  return value.trim();
}

function sendServiceError(error, response, next) {
  if (
    error instanceof ThreadsAnalyticsError ||
    error instanceof ThreadsScraperError
  ) {
    return response.status(error.status).json({
      error: { message: error.message },
    });
  }

  return next(error);
}

router.post("/posts/analyze", authenticate, async (request, response, next) => {
  const body =
    request.body &&
    typeof request.body === "object" &&
    !Array.isArray(request.body)
      ? request.body
      : {};

  try {
    const result = await analyzePost(
      request.user.id,
      body.post ?? body.postUrl ?? body.url,
      typeof body.timezone === "string" ? body.timezone : "UTC",
    );
    return response.json(result);
  } catch (error) {
    return sendServiceError(error, response, next);
  }
});

router.get("/users/analytics", authenticate, async (request, response, next) => {
  try {
    const user = readQueryString(request.query.user, "user", true);
    const cursor = readQueryString(request.query.cursor, "cursor", false);
    const timezone = readQueryString(request.query.timezone, "timezone", false) || "UTC";
    const result = await analyzeUser(
      request.user.id,
      user,
      cursor,
      timezone,
    );
    return response.json(result);
  } catch (error) {
    return sendServiceError(error, response, next);
  }
});

module.exports = router;
