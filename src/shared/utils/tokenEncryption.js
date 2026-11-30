const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");

const algorithm = "aes-256-gcm";

function getEncryptionKey() {
  const encodedKey = process.env.META_TOKEN_ENCRYPTION_KEY;
  if (!encodedKey || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedKey)) {
    throw new Error("META_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }

  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64") !== encodedKey) {
    throw new Error("META_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }

  return key;
}

function validateEncryptionKey() {
  getEncryptionKey();
}

function encryptToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);

  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

function decryptToken(value) {
  const parts = value.split(":");
  if (parts.length !== 4 || parts[0] !== "v1" || !parts[1] || !parts[2] || !parts[3]) {
    throw new Error("Encrypted Meta token has an unsupported format.");
  }

  const [, encodedIv, encodedTag, encodedData] = parts;
  const decipher = createDecipheriv(
    algorithm,
    getEncryptionKey(),
    Buffer.from(encodedIv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(encodedTag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(encodedData, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

module.exports = { decryptToken, encryptToken, validateEncryptionKey };
