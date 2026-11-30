const jwt = require("jsonwebtoken");
const { prisma } = require("../../shared/config/database");
const { getJwtSecret } = require("../../shared/config/security");
const { encryptToken, validateEncryptionKey } = require("../../shared/utils/tokenEncryption");

const stateLifetimeMs = 60 * 60 * 1000;
const maxStateLength = 2048;
const threadsScopes = ["threads_basic", "threads_content_publish", "threads_delete"];
const threadsScopeDescriptions = {
  threads_basic:
    "Read the connected Threads profile's basic fields (ID and username).",
  threads_content_publish:
    "Publish content on the connected Threads profile.",
  threads_delete:
    "Delete content from the connected Threads profile.",
};
const threadsGraphHost = "graph.threads.net";
const threadsAuthorizeUrl = "https://threads.net/oauth/authorize";

class ThreadsApiError extends Error {}

function describeThreadsScopes(scopes) {
  return scopes.map((scope) => ({
    scope,
    description:
      threadsScopeDescriptions[scope] ??
      "No capability description is configured for this scope.",
  }));
}

function getThreadsFrontendRedirectUrl() {
  const configuredUrl = process.env.FRONTEND_URL || "http://localhost:5173";
  const frontendUrl = new URL(configuredUrl);

  if (
    !["http:", "https:"].includes(frontendUrl.protocol) ||
    frontendUrl.username ||
    frontendUrl.password
  ) {
    const error = new Error("FRONTEND_URL must be an absolute HTTP(S) URL.");
    error.status = 503;
    throw error;
  }

  const redirectUrl = new URL("/shopee-api-settings", frontendUrl.origin);
  redirectUrl.searchParams.set("threads", "connected");
  return redirectUrl.toString();
}

function getThreadsConfig() {
  const config = {
    appId: process.env.META_THREADS_APP_ID,
    appSecret: process.env.META_THREADS_APP_SECRET,
    redirectUri: process.env.META_THREADS_REDIRECT_URI,
  };
  const missing = Object.entries(config)
    .filter(([, value]) => !value)
    .map(([key]) => {
      const envName = {
        appId: "META_THREADS_APP_ID",
        appSecret: "META_THREADS_APP_SECRET",
        redirectUri: "META_THREADS_REDIRECT_URI",
      }[key];
      return envName;
    });

  if (missing.length > 0) {
    const error = new Error(`Missing Threads OAuth configuration: ${missing.join(", ")}.`);
    error.status = 503;
    throw error;
  }

  return config;
}

function buildAuthorizationUrl(state, config) {
  const authorizationUrl = new URL(threadsAuthorizeUrl);
  authorizationUrl.searchParams.set("client_id", config.appId);
  authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("scope", threadsScopes.join(","));
  authorizationUrl.searchParams.set("state", state);
  return authorizationUrl.toString();
}

async function createAuthorizationRequest(userId) {
  const config = getThreadsConfig();
  validateEncryptionKey();

  const state = jwt.sign({ provider: "THREADS" }, getJwtSecret(), {
    algorithm: "HS256",
    audience: "vox-oauth-state",
    expiresIn: Math.floor(stateLifetimeMs / 1000),
    issuer: "vox-backend",
    subject: userId,
  });

  return {
    authorizationUrl: buildAuthorizationUrl(state, config),
    expiresIn: Math.floor(stateLifetimeMs / 1000),
  };
}

async function consumeAuthorizationState(state) {
  if (typeof state !== "string" || state.length > maxStateLength) {
    return null;
  }

  try {
    const payload = jwt.verify(state, getJwtSecret(), {
      algorithms: ["HS256"],
      audience: "vox-oauth-state",
      issuer: "vox-backend",
    });

    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      payload.provider !== "THREADS"
    ) {
      return null;
    }

    return {
      userId: payload.sub,
      provider: payload.provider,
    };
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return null;
    }
    throw error;
  }
}

async function requestJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ThreadsApiError("Threads API request failed.");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new ThreadsApiError("Threads API returned an invalid response.");
  }

  if (
    !result ||
    typeof result !== "object" ||
    !response.ok ||
    result.error ||
    result.error_type ||
    result.error_message
  ) {
    throw new ThreadsApiError("Threads API rejected the OAuth request.");
  }

  return result;
}

function accessTokenExpiry(expiresIn) {
  const seconds = Number(expiresIn);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(Date.now() + seconds * 1000)
    : null;
}

async function exchangeCode(code, config) {
  const form = new URLSearchParams({
    client_id: config.appId,
    client_secret: config.appSecret,
    code,
    grant_type: "authorization_code",
    redirect_uri: config.redirectUri,
  });

  const shortLived = await requestJson(
    `https://${threadsGraphHost}/oauth/access_token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    },
  );

  if (typeof shortLived.access_token !== "string") {
    throw new ThreadsApiError("Threads did not return an access token.");
  }

  const longLivedUrl = new URL(`https://${threadsGraphHost}/access_token`);
  longLivedUrl.searchParams.set("grant_type", "th_exchange_token");
  longLivedUrl.searchParams.set("client_secret", config.appSecret);
  longLivedUrl.searchParams.set("access_token", shortLived.access_token);

  const longLived = await requestJson(longLivedUrl);
  if (typeof longLived.access_token !== "string") {
    throw new ThreadsApiError("Threads did not return a long-lived access token.");
  }

  return longLived;
}

async function fetchProfile(accessToken) {
  const profileUrl = new URL(`https://${threadsGraphHost}/v1.0/me`);
  profileUrl.searchParams.set("fields", "id,username");
  profileUrl.searchParams.set("access_token", accessToken);
  const profile = await requestJson(profileUrl);

  if (profile.id === undefined || profile.id === null) {
    throw new ThreadsApiError("Threads returned an invalid profile.");
  }

  const accountId = String(profile.id);
  const username =
    typeof profile.username === "string"
      ? `@${profile.username.replace(/^@/, "")}`
      : accountId;

  return { accountId, username };
}

async function saveConnection({ userId, accessToken, expiresIn, account }) {
  const now = new Date();
  const connection = await prisma.metaConnection.upsert({
    where: { userId_provider: { userId, provider: "THREADS" } },
    create: {
      userId,
      provider: "THREADS",
      accessTokenEncrypted: encryptToken(accessToken),
      tokenExpiresAt: accessTokenExpiry(expiresIn),
      graphApiVersion: "v1.0",
      scopes: threadsScopes,
      status: "ACTIVE",
      lastSyncedAt: now,
      accounts: {
        create: {
          platform: "THREADS",
          externalAccountId: account.accountId,
          externalAccountName: account.username,
          accessTokenEncrypted: encryptToken(accessToken),
          tokenExpiresAt: accessTokenExpiry(expiresIn),
          lastSyncedAt: now,
        },
      },
    },
    update: {
      accessTokenEncrypted: encryptToken(accessToken),
      tokenExpiresAt: accessTokenExpiry(expiresIn),
      graphApiVersion: "v1.0",
      scopes: threadsScopes,
      status: "ACTIVE",
      lastSyncedAt: now,
      lastError: null,
      accounts: {
        deleteMany: {},
        create: {
          platform: "THREADS",
          externalAccountId: account.accountId,
          externalAccountName: account.username,
          accessTokenEncrypted: encryptToken(accessToken),
          tokenExpiresAt: accessTokenExpiry(expiresIn),
          lastSyncedAt: now,
        },
      },
    },
    select: {
      id: true,
      provider: true,
      tokenExpiresAt: true,
      scopes: true,
      accounts: {
        select: {
          id: true,
          platform: true,
          externalAccountId: true,
          externalAccountName: true,
        },
      },
    },
  });

  return {
    connectionId: connection.id,
    provider: connection.provider,
    tokenExpiresAt: connection.tokenExpiresAt,
    scopes: connection.scopes,
    permissions: describeThreadsScopes(connection.scopes),
    accounts: connection.accounts,
  };
}

async function completeAuthorization(userId, code) {
  const config = getThreadsConfig();
  const token = await exchangeCode(code, config);
  const account = await fetchProfile(token.access_token);

  return saveConnection({
    userId,
    accessToken: token.access_token,
    expiresIn: token.expires_in,
    account,
  });
}

module.exports = {
  ThreadsApiError,
  buildAuthorizationUrl,
  completeAuthorization,
  consumeAuthorizationState,
  createAuthorizationRequest,
  describeThreadsScopes,
  getThreadsFrontendRedirectUrl,
};
