const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildAuthorizationUrl } = require("../src/modules/meta/metaOAuth.service");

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
