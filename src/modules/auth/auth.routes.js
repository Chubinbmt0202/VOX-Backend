const bcrypt = require("bcryptjs");
const express = require("express");
const jwt = require("jsonwebtoken");
const { prisma } = require("../../shared/config/database");
const { getJwtSecret } = require("../../shared/config/security");
const { authenticate } = require("../../shared/middleware/authenticate");

const router = express.Router();
const passwordMinLength = 12;
const passwordMaxBytes = 72;

function createAccessToken(userId, secret, tokenVersion) {
  return jwt.sign({ tokenVersion }, secret, {
    algorithm: "HS256",
    audience: "vox-api",
    expiresIn: "1h",
    issuer: "vox-backend",
    subject: userId,
  });
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

router.post("/register", async (request, response, next) => {
  const body = request.body && typeof request.body === "object" ? request.body : {};
  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";
  const password =
    typeof body.password === "string" ? body.password : "";

  if (!isValidEmail(email)) {
    return response.status(400).json({
      error: { message: "A valid email address is required." },
    });
  }

  if (
    password.length < passwordMinLength ||
    Buffer.byteLength(password, "utf8") > passwordMaxBytes
  ) {
    return response.status(400).json({
      error: {
        message: "Password must be at least 12 characters and no more than 72 bytes.",
      },
    });
  }

  try {
    const secret = getJwtSecret();
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: { email, passwordHash },
      select: { id: true, email: true, tokenVersion: true },
    });

    return response.status(201).json({
      user: { id: user.id, email: user.email },
      accessToken: createAccessToken(user.id, secret, user.tokenVersion),
      tokenType: "Bearer",
      expiresIn: 3600,
    });
  } catch (error) {
    if (error.code === "P2002") {
      return response.status(409).json({
        error: { message: "An account with this email already exists." },
      });
    }

    return next(error);
  }
});

router.post("/login", async (request, response, next) => {
  const body = request.body && typeof request.body === "object" ? request.body : {};
  console.log("Login request body:", body); // Debugging line
  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";
  const password =
    typeof body.password === "string" ? body.password : "";

  if (
    !isValidEmail(email) ||
    password.length === 0 ||
    Buffer.byteLength(password, "utf8") > passwordMaxBytes
  ) {
    return response.status(400).json({
      error: { message: "A valid email address and password are required." },
    });
  }

  try {
    const secret = getJwtSecret();
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (
      !user ||
      user.status !== "ACTIVE" ||
      !(await bcrypt.compare(password, user.passwordHash))
    ) {
      return response.status(401).json({
        error: { message: "Email or password is incorrect." },
      });
    }

    return response.json({
      user: { id: user.id, email: user.email },
      accessToken: createAccessToken(user.id, secret, user.tokenVersion),
      tokenType: "Bearer",
      expiresIn: 3600,
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/logout", authenticate, async (request, response, next) => {
  try {
    await prisma.user.update({
      where: { id: request.user.id },
      data: { tokenVersion: { increment: 1 } },
    });

    return response.json({
      message: "Logged out successfully. All access tokens are now invalid.",
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
