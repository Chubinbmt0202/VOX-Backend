const maxResponseBytes = 10 * 1024 * 1024;
const requestTimeoutMs = 20000;

class ThreadsScraperError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getScraperBaseUrl() {
  const configuredUrl =
    process.env.THREADS_SCRAPER_URL || "http://localhost:8000";
  let baseUrl;

  try {
    baseUrl = new URL(configuredUrl);
  } catch {
    throw new ThreadsScraperError(
      503,
      "THREADS_SCRAPER_URL must be an absolute HTTP(S) URL.",
    );
  }

  if (
    !["http:", "https:"].includes(baseUrl.protocol) ||
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new ThreadsScraperError(
      503,
      "THREADS_SCRAPER_URL must be an absolute HTTP(S) URL without credentials or query.",
    );
  }

  return baseUrl;
}

async function getScraperJson(path, parameters = {}) {
  const baseUrl = getScraperBaseUrl();
  const endpoint = new URL(path.replace(/^\/+/, ""), `${baseUrl.toString().replace(/\/+$/, "")}/`);

  for (const [key, value] of Object.entries(parameters)) {
    if (value !== undefined && value !== null && value !== "") {
      endpoint.searchParams.set(key, String(value));
    }
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(requestTimeoutMs),
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new ThreadsScraperError(
      502,
      "Unable to connect to the Threads scraper service.",
    );
  }

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
    throw new ThreadsScraperError(502, "Threads scraper response exceeded size limit.");
  }

  let responseText;
  try {
    responseText = await response.text();
  } catch {
    throw new ThreadsScraperError(
      502,
      "Unable to read the Threads scraper response.",
    );
  }

  if (Buffer.byteLength(responseText, "utf8") > maxResponseBytes) {
    throw new ThreadsScraperError(502, "Threads scraper response exceeded size limit.");
  }

  let data;
  try {
    data = JSON.parse(responseText);
  } catch {
    throw new ThreadsScraperError(
      502,
      "Threads scraper returned an invalid JSON response.",
    );
  }

  if (!response.ok) {
    const status = response.status === 404 ? 404 : 502;
    throw new ThreadsScraperError(
      status,
      status === 404
        ? "The requested Threads content was not found."
        : "Threads scraper rejected the request.",
    );
  }

  return data;
}

module.exports = {
  ThreadsScraperError,
  getScraperJson,
};
