const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const { after, test } = require("node:test");

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
}

const secret = "threads-analysis-test-jwt-secret-at-least-32";
process.env.JWT_SECRET = secret;
process.env.THREADS_SCRAPER_URL = "http://localhost:8000";

const { prisma } = require("../src/shared/config/database");
const app = require("../src/app");

const originalFetch = globalThis.fetch;
const originalFindUnique = prisma.user.findUnique;
const authToken = jwt.sign(
  { tokenVersion: 0 },
  secret,
  {
    algorithm: "HS256",
    audience: "vox-api",
    expiresIn: "1h",
    issuer: "vox-backend",
    subject: "user-123",
  },
);

after(() => {
  globalThis.fetch = originalFetch;
  prisma.user.findUnique = originalFindUnique;
});

function request(server, path, token) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const requestOptions = {
      hostname: "127.0.0.1",
      port,
      path,
      method: "GET",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    };
    const outgoing = http.request(requestOptions, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        resolve({ status: response.statusCode, body: JSON.parse(body) });
      });
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("scraper proxy routes require auth and forward the request to scraper", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  prisma.user.findUnique = async () => ({
    id: "user-123",
    status: "ACTIVE",
    tokenVersion: 0,
  });
  let upstreamUrl;
  globalThis.fetch = async (url) => {
    upstreamUrl = new URL(url);
    return new Response(JSON.stringify({ tag: { name: "threads" }, threads: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const unauthorized = await request(
      server,
      "/api/threads-scraper/search/tags?tag=threads",
    );
    assert.equal(unauthorized.status, 401);

    const response = await request(
      server,
      "/api/threads-scraper/search/tags?tag=threads",
      authToken,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      tag: { name: "threads" },
      threads: [],
    });
    assert.equal(upstreamUrl.origin, "http://localhost:8000");
    assert.equal(upstreamUrl.pathname, "/search/tags");
    assert.equal(upstreamUrl.searchParams.get("tag"), "threads");
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
