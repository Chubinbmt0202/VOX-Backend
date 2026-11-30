const express = require("express");
const { authenticate } = require("../../shared/middleware/authenticate");
const {
  ThreadsApiError,
  completeAuthorization,
  consumeAuthorizationState,
  createAuthorizationRequest,
} = require("./metaOAuth.service");

const router = express.Router();

function getQueryString(value) {
  return typeof value === "string" ? value : "";
}

router.post("/connect", authenticate, async (request, response, next) => {
  try {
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

    const result = await completeAuthorization(savedState.userId, code);
    const accounts = Array.isArray(result.accounts) ? result.accounts : [];

    console.info(
      JSON.stringify({
        event: "threads.oauth.connected",
        completedAt: new Date().toISOString(),
        userId: savedState.userId,
        connectionId: result.connectionId,
        accountCount: accounts.length,
        accounts: accounts.map((account) => ({
          platform: account.platform,
          accountId: account.externalAccountId,
          name: account.externalAccountName,
        })),
      }),
    );

    return response.json({
      status: "connected",
      ...result,
    });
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
