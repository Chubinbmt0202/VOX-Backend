const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  buildAuthorizationUrl,
  consumeAuthorizationState,
  createAuthorizationRequest,
} = require("../src/modules/meta/metaOAuth.service");

test("Threads authorization uses the Threads API authorize endpoint and threads_basic", () => {
  const authorizationUrl = new URL(
    buildAuthorizationUrl("oauth-state", {
      appId: "threads-app-id",
      redirectUri: "https://example.ngrok-free.app/api/meta/oauth/threads/callback",
    }),
  );

  assert.equal(authorizationUrl.origin, "https://threads.net");
  assert.equal(authorizationUrl.pathname, "/oauth/authorize");
  assert.equal(authorizationUrl.searchParams.get("client_id"), "threads-app-id");
  assert.equal(
    authorizationUrl.searchParams.get("redirect_uri"),
    "https://example.ngrok-free.app/api/meta/oauth/threads/callback",
  );
  assert.equal(authorizationUrl.searchParams.get("response_type"), "code");
  assert.equal(authorizationUrl.searchParams.get("scope"), "threads_basic");
  assert.equal(authorizationUrl.searchParams.get("state"), "oauth-state");
});

test("generated Threads OAuth state can be verified by the callback", async () => {
  const env = {
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters",
    META_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    META_THREADS_APP_ID: "threads-app-id",
    META_THREADS_APP_SECRET: "threads-app-secret",
    META_THREADS_REDIRECT_URI:
      "https://example.ngrok-free.app/api/meta/oauth/threads/callback",
  };
  const previousEnv = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]]),
  );

  try {
    Object.assign(process.env, env);

    const { authorizationUrl, expiresIn } =
      await createAuthorizationRequest("user-123");
    const state = new URL(authorizationUrl).searchParams.get("state");

    assert.equal(expiresIn, 3600);
    assert.ok(state.length > 128);
    assert.deepEqual(await consumeAuthorizationState(state), {
      userId: "user-123",
      provider: "THREADS",
    });
  } finally {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
});
