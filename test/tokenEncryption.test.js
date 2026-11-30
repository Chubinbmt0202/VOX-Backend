const assert = require("node:assert/strict");
const { after, test } = require("node:test");
const { decryptToken, encryptToken } = require("../src/shared/utils/tokenEncryption");

const originalKey = process.env.META_TOKEN_ENCRYPTION_KEY;
process.env.META_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

after(() => {
  if (originalKey === undefined) {
    delete process.env.META_TOKEN_ENCRYPTION_KEY;
  } else {
    process.env.META_TOKEN_ENCRYPTION_KEY = originalKey;
  }
});

test("encrypted Meta tokens can be decrypted", () => {
  const token = "meta-access-token";
  const encrypted = encryptToken(token);

  assert.notEqual(encrypted, token);
  assert.equal(decryptToken(encrypted), token);
});

test("tampered Meta tokens fail authentication", () => {
  const encrypted = encryptToken("meta-access-token");
  const parts = encrypted.split(":");
  parts[2] = `${parts[2][0] === "A" ? "B" : "A"}${parts[2].slice(1)}`;

  assert.throws(() => decryptToken(parts.join(":")));
});
