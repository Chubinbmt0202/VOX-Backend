const express = require("express");
const { authenticate } = require("../../shared/middleware/authenticate");
const { prisma } = require("../../shared/config/database");
const {
  ThreadsApiError,
  ThreadsPostError,
  completeAuthorization,
  consumeAuthorizationState,
  createAuthorizationRequest,
  getThreadsFrontendRedirectUrl,
  publishPost,
} = require("./metaOAuth.service");

const router = express.Router();

router.post("/threads/posts", authenticate, async (request, response, next) => {
  const body =
    request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body
      : {};

  try {
    const post = await publishPost(request.user.id, body);
    return response.status(201).json({ post });
  } catch (error) {
    if (error instanceof ThreadsPostError) {
      return response.status(error.status).json({
        error: { message: error.message },
      });
    }

    if (error instanceof ThreadsApiError) {
      return response.status(502).json({
        error: { message: "Threads rejected the post." },
      });
    }

    return next(error);
  }
});

function getQueryString(value) {
  return typeof value === "string" ? value : "";
}

router.get("/connections", authenticate, async (request, response, next) => {
  try {
    const connections = await prisma.metaConnection.findMany({
      where: { userId: request.user.id },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        provider: true,
        tokenExpiresAt: true,
        status: true,
        scopes: true,
        lastSyncedAt: true,
        lastError: true,
        createdAt: true,
        updatedAt: true,
        accounts: {
          select: {
            id: true,
            platform: true,
            externalAccountId: true,
            externalAccountName: true,
            isEnabled: true,
            tokenExpiresAt: true,
            lastSyncedAt: true,
            lastError: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    return response.json({ connections });
  } catch (error) {
    return next(error);
  }
});

router.post("/connect", authenticate, async (request, response, next) => {
  try {
    getThreadsFrontendRedirectUrl();
    const result = await createAuthorizationRequest(request.user.id);
    return response.status(201).json(result);
  } catch (error) {
    return next(error);
  }
});

router.get("/oauth/threads/callback", async (request, response, next) => {
  const state = getQueryString(request.query.state);
  if (!state) {
    return response.status(400).json({
      error: { message: "OAuth state is missing." },
    });
  }

  try {
    const savedState = await consumeAuthorizationState(state);
    if (!savedState) {
      return response.status(400).json({
        error: { message: "OAuth state is invalid, expired, or already used." },
      });
    }

    if (request.query.error || !getQueryString(request.query.code)) {
      return response.status(400).json({
        error: { message: "Threads authorization was denied or did not return a code." },
      });
    }

    const code = getQueryString(request.query.code);
    if (code.length > 4096) {
      return response.status(400).json({
        error: { message: "Threads returned an invalid authorization code." },
      });
    }

    const frontendRedirectUrl = getThreadsFrontendRedirectUrl();
    const result = await completeAuthorization(savedState.userId, code);
    const accounts = Array.isArray(result.accounts) ? result.accounts : [];

    console.info(
      JSON.stringify({
        event: "threads.oauth.connected",
        completedAt: new Date().toISOString(),
        userId: savedState.userId,
        connectionId: result.connectionId,
        accountCount: accounts.length,
        requestedScopes: result.scopes,
        permissions: result.permissions,
        accounts: accounts.map((account) => ({
          platform: account.platform,
          accountId: account.externalAccountId,
          name: account.externalAccountName,
        })),
      }),
    );

    return response.redirect(303, frontendRedirectUrl);
  } catch (error) {
    if (error instanceof ThreadsApiError) {
      console.error(
        JSON.stringify({
          event: "threads.oauth.failed",
          message: error.message,
        }),
      );
      return response.status(502).json({
        error: { message: "Threads rejected the connection request." },
      });
    }

    return next(error);
  }
});

module.exports = router;
