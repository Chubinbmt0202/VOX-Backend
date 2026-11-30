function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    const error = new Error(
      "JWT_SECRET must be set to a value of at least 32 characters.",
    );
    error.status = 503;
    throw error;
  }

  return secret;
}

module.exports = { getJwtSecret };
