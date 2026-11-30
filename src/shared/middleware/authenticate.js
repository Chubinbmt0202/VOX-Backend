const jwt = require("jsonwebtoken");
const { prisma } = require("../config/database");
const { getJwtSecret } = require("../config/security");

function isTokenVersionValid(tokenVersion, userTokenVersion) {
  const version = tokenVersion === undefined ? 0 : tokenVersion;
  return (
    Number.isSafeInteger(version) &&
    version >= 0 &&
    version === userTokenVersion
  );
}

async function authenticate(request, response, next) {
  const match = /^Bearer ([^\s]+)$/.exec(request.get("authorization") || "");
  if (!match) {
    return response.status(401).json({
      error: { message: "A valid Bearer token is required." },
    });
  }

  let payload;
  try {
    payload = jwt.verify(match[1], getJwtSecret(), {
      algorithms: ["HS256"],
      audience: "vox-api",
      issuer: "vox-backend",
    });
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return response.status(401).json({
        error: { message: "The access token is invalid or expired." },
      });
    }

    return next(error);
  }

  if (typeof payload === "string" || typeof payload.sub !== "string") {
    return response.status(401).json({
      error: { message: "The access token is invalid or expired." },
    });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, status: true, tokenVersion: true },
    });

    if (
      !user ||
      user.status !== "ACTIVE" ||
      !isTokenVersionValid(payload.tokenVersion, user.tokenVersion)
    ) {
      return response.status(401).json({
        error: { message: "The access token is invalid or expired." },
      });
    }

    request.user = { id: user.id };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { authenticate, isTokenVersionValid };
