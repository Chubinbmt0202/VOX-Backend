const assert = require("node:assert/strict");
const { after, test } = require("node:test");

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
}

const { prisma } = require("../src/shared/config/database");
const { encryptToken } = require("../src/shared/utils/tokenEncryption");
const {
  ThreadsPostError,
  publishPost,
} = require("../src/modules/meta/metaOAuth.service");

const originalFetch = globalThis.fetch;
const originalEncryptionKey = process.env.META_TOKEN_ENCRYPTION_KEY;
const originalFindFirst = prisma.metaConnection.findFirst;

process.env.META_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

after(() => {
  globalThis.fetch = originalFetch;
  prisma.metaConnection.findFirst = originalFindFirst;
  if (originalEncryptionKey === undefined) {
    delete process.env.META_TOKEN_ENCRYPTION_KEY;
  } else {
    process.env.META_TOKEN_ENCRYPTION_KEY = originalEncryptionKey;
  }
});

test("publishes a text post using the connected Threads account", async () => {
  const requestedUrls = [];
  let connectionQuery;
  prisma.metaConnection.findFirst = async (query) => {
    connectionQuery = query;
    return {
      accessTokenEncrypted: encryptToken("threads-access-token"),
      tokenExpiresAt: null,
      graphApiVersion: "v1.0",
      scopes: ["threads_basic", "threads_content_publish"],
      accounts: [
        {
          externalAccountId: "threads-user-123",
          accessTokenEncrypted: null,
          tokenExpiresAt: null,
        },
      ],
    };
  };
  globalThis.fetch = async (url, options) => {
    requestedUrls.push({ url: String(url), options });
    const body = options.body;
    if (requestedUrls.length === 1) {
      assert.equal(body.get("media_type"), "TEXT");
      assert.equal(body.get("text"), "Hello from Vox");
      return new Response(JSON.stringify({ id: "container-123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    assert.equal(body.get("creation_id"), "container-123");
    return new Response(JSON.stringify({ id: "published-456" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await publishPost("user-123", { text: "Hello from Vox" });

  assert.deepEqual(result, { id: "published-456" });
  assert.equal(requestedUrls.length, 2);
  assert.equal(
    requestedUrls[0].url,
    "https://graph.threads.net/v1.0/threads-user-123/threads",
  );
  assert.equal(
    requestedUrls[1].url,
    "https://graph.threads.net/v1.0/threads-user-123/threads_publish",
  );
  for (const request of requestedUrls) {
    assert.equal(request.options.body.get("access_token"), "threads-access-token");
  }
  assert.equal(connectionQuery.where.userId, "user-123");
  assert.equal(connectionQuery.where.provider, "THREADS");
});

test("rejects empty or oversized Threads text before database or network access", async () => {
  await assert.rejects(
    publishPost("user-123", { text: "   " }),
    (error) => error instanceof ThreadsPostError && error.status === 400,
  );
  await assert.rejects(
    publishPost("user-123", { text: "x".repeat(501) }),
    (error) => error instanceof ThreadsPostError && error.status === 400,
  );
  await assert.rejects(
    publishPost("user-123", { text: "Photo", imageUrl: "http://example.test/a.jpg" }),
    (error) => error instanceof ThreadsPostError && error.status === 400,
  );
});

test("publishes an image post with an optional caption", async () => {
  prisma.metaConnection.findFirst = async () => ({
    accessTokenEncrypted: encryptToken("threads-access-token"),
    tokenExpiresAt: null,
    graphApiVersion: "v1.0",
    scopes: ["threads_basic", "threads_content_publish"],
    accounts: [
      {
        externalAccountId: "threads-user-123",
        accessTokenEncrypted: null,
        tokenExpiresAt: null,
      },
    ],
  });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), body: options.body });
    const id = requests.length === 1 ? "container-image" : "published-image";
    return new Response(JSON.stringify({ id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await publishPost("user-123", {
    text: "A photo from today",
    imageUrl: "https://cdn.example.com/photo.jpg",
  });

  assert.deepEqual(result, { id: "published-image" });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.get("media_type"), "IMAGE");
  assert.equal(
    requests[0].body.get("image_url"),
    "https://cdn.example.com/photo.jpg",
  );
  assert.equal(requests[0].body.get("text"), "A photo from today");
  assert.equal(requests[1].body.get("creation_id"), "container-image");
});

test("publishes an image without a caption", async () => {
  prisma.metaConnection.findFirst = async () => ({
    accessTokenEncrypted: encryptToken("threads-access-token"),
    tokenExpiresAt: null,
    graphApiVersion: "v1.0",
    scopes: ["threads_content_publish"],
    accounts: [
      {
        externalAccountId: "threads-user-123",
        accessTokenEncrypted: null,
        tokenExpiresAt: null,
      },
    ],
  });
  let requestCount = 0;
  globalThis.fetch = async (_url, options) => {
    requestCount += 1;
    if (requestCount === 1) {
      assert.equal(options.body.get("media_type"), "IMAGE");
      assert.equal(options.body.get("image_url"), "https://cdn.example.com/photo.jpg");
      assert.equal(options.body.has("text"), false);
    } else {
      assert.equal(options.body.get("creation_id"), "container-id");
    }

    return new Response(
      JSON.stringify({ id: requestCount === 1 ? "container-id" : "post-id" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const result = await publishPost("user-123", {
    imageUrl: "https://cdn.example.com/photo.jpg",
  });
  assert.deepEqual(result, { id: "post-id" });
  assert.equal(requestCount, 2);
});
