const express = require("express");
const { authenticate } = require("../../shared/middleware/authenticate");
const {
  getScraperJson,
  ThreadsScraperError,
} = require("./threadsScraper.service");

const router = express.Router();
const proxyEndpoints = [
  { route: "/posts/details", upstream: "/posts/details", required: ["post"] },
  { route: "/posts/replies", upstream: "/posts/replies", required: ["post"] },
  { route: "/users/profile", upstream: "/users/profile", required: ["user"] },
  {
    route: "/users/threads",
    upstream: "/users/threads",
    required: ["user"],
    optional: ["cursor"],
  },
  {
    route: "/search/posts",
    upstream: "/search/posts",
    required: ["query"],
    optional: ["sort"],
  },
  { route: "/search/users", upstream: "/search/users", required: ["query"] },
  { route: "/search/tags", upstream: "/search/tags", required: ["tag"] },
];

function readQueryValue(value, key, required) {
  if (typeof value !== "string" || value.length > 2048 || !value.trim()) {
    if (required) {
      throw new ThreadsScraperError(400, `Query parameter '${key}' is required.`);
    }
    return undefined;
  }

  return value.trim();
}

function registerProxyEndpoint(endpoint) {
  router.get(endpoint.route, authenticate, async (request, response, next) => {
    try {
      const parameters = {};
      for (const key of endpoint.required) {
        parameters[key] = readQueryValue(request.query[key], key, true);
      }
      for (const key of endpoint.optional || []) {
        parameters[key] = readQueryValue(request.query[key], key, false);
      }

      const result = await getScraperJson(endpoint.upstream, parameters);
      return response.json(result);
    } catch (error) {
      if (error instanceof ThreadsScraperError) {
        return response.status(error.status).json({
          error: { message: error.message },
        });
      }

      return next(error);
    }
  });
}

for (const endpoint of proxyEndpoints) {
  registerProxyEndpoint(endpoint);
}

module.exports = router;
