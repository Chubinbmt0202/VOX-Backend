const { createHash } = require("node:crypto");

const affiliateApiUrl =
  process.env.SHOPEE_AFFILIATE_API_URL ||
  "https://open-api.affiliate.shopee.com/graphql";
const allowedShopeeHosts = new Set([
  "s.shopee.vn",
  "shope.ee",
  "shopee.vn",
  "www.shopee.vn",
]);
const shortShopeeHosts = new Set(["s.shopee.vn", "shope.ee"]);
const maxRedirects = 5;

class ShopeeResolveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseShopeeUrl(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new ShopeeResolveError(400, "A valid Shopee product URL is required.");
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ShopeeResolveError(400, "The product URL is invalid.");
  }

  if (
    url.protocol !== "https:" ||
    !allowedShopeeHosts.has(url.hostname.toLowerCase()) ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new ShopeeResolveError(400, "The URL must use a supported Shopee domain.");
  }

  return url;
}

function extractShopeeProductIds(url) {
  const productPath =
    /\/product\/(\d{1,20})\/(\d{1,20})(?:\/|$)/.exec(url.pathname);
  const shortProductPath =
    /-i\.(\d{1,20})\.(\d{1,20})(?:\/|$)/.exec(url.pathname);
  const match = productPath || shortProductPath;

  if (!match) {
    throw new ShopeeResolveError(400, "The Shopee URL does not contain a product ID.");
  }

  return { shopId: match[1], itemId: match[2] };
}

async function followShopeeShortUrl(inputUrl) {
  let currentUrl = inputUrl;

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    let response;
    try {
      response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: { Range: "bytes=0-0" },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new ShopeeResolveError(502, "Unable to resolve the Shopee short link.");
    }

    if (response.body) {
      try {
        await response.body.cancel();
      } catch {
        throw new ShopeeResolveError(
          502,
          "Unable to process the Shopee short-link response.",
        );
      }
    }

    if (response.status < 300 || response.status >= 400) {
      throw new ShopeeResolveError(400, "The Shopee short link did not redirect to a product.");
    }

    const location = response.headers.get("location");
    if (!location) {
      throw new ShopeeResolveError(400, "The Shopee short link has no redirect target.");
    }

    let nextUrl;
    try {
      nextUrl = parseShopeeUrl(new URL(location, currentUrl).toString());
    } catch (error) {
      if (error instanceof ShopeeResolveError) {
        throw error;
      }
      throw new ShopeeResolveError(400, "The Shopee short link redirect is invalid.");
    }

    if (!shortShopeeHosts.has(nextUrl.hostname.toLowerCase())) {
      return nextUrl;
    }

    currentUrl = nextUrl.toString();
  }

  throw new ShopeeResolveError(400, "The Shopee short link has too many redirects.");
}

function getAffiliateConfig() {
  const appId = process.env.SHOPEE_AFFILIATE_APP_ID;
  const secret = process.env.SHOPEE_AFFILIATE_APP_SECRET;

  if (!appId || !secret) {
    throw new ShopeeResolveError(
      502,
      "Shopee Affiliate API credentials are not configured.",
    );
  }

  let endpoint;
  try {
    endpoint = new URL(affiliateApiUrl);
  } catch {
    throw new ShopeeResolveError(502, "Shopee Affiliate API URL is invalid.");
  }

  if (endpoint.protocol !== "https:") {
    throw new ShopeeResolveError(502, "Shopee Affiliate API must use HTTPS.");
  }

  return { appId, secret, endpoint: endpoint.toString() };
}

function createAffiliateAuthorization(appId, secret, timestamp, payload) {
  const signature = createHash("sha256")
    .update(`${appId}${timestamp}${payload}${secret}`)
    .digest("hex");

  return `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`;
}

function parseNumericValue(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }

  const parsed = Number.parseFloat(String(value).replace(/%$/, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRate(value) {
  const parsed = parseNumericValue(value);
  if (parsed === null) {
    return null;
  }

  return String(value).endsWith("%") ? parsed : parsed * 100;
}

function roundCurrency(value) {
  return value === null ? null : Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeProduct(product, ids, originalUrl) {
  const price = parseNumericValue(product.priceMin);
  const commissionRate = normalizeRate(product.commissionRate);
  const discountPercent = normalizeRate(product.priceDiscountRate);
  const imageUrl =
    typeof product.imageUrl === "string" ? product.imageUrl : null;
  const validDiscount =
    discountPercent !== null && discountPercent > 0 && discountPercent < 100;
  const originalPrice =
    price !== null && validDiscount
      ? roundCurrency(price / (1 - discountPercent / 100))
      : null;
  const canonicalProductUrl =
    typeof product.productLink === "string" && product.productLink
      ? product.productLink
      : `https://shopee.vn/product/${ids.shopId}/${ids.itemId}`;

  return {
    itemId: String(product.itemId ?? ids.itemId),
    shopId: String(product.shopId ?? ids.shopId),
    name: typeof product.productName === "string" ? product.productName : "",
    imageUrl,
    images: imageUrl ? [imageUrl] : [],
    price: roundCurrency(price),
    originalPrice: roundCurrency(originalPrice),
    discountPercent,
    commissionRate,
    commissionAmount:
      price !== null && commissionRate !== null
        ? roundCurrency((price * commissionRate) / 100)
        : null,
    sales: parseNumericValue(product.sales),
    rating: parseNumericValue(product.ratingStar),
    shopName: typeof product.shopName === "string" ? product.shopName : null,
    productUrl: canonicalProductUrl,
    affiliateShortUrl:
      typeof product.offerLink === "string" && product.offerLink
        ? product.offerLink
        : shortShopeeHosts.has(new URL(originalUrl).hostname.toLowerCase())
          ? originalUrl
          : null,
  };
}

async function fetchAffiliateProduct(ids) {
  const { appId, secret, endpoint } = getAffiliateConfig();
  const query = `
    query ProductOffer {
      productOfferV2(itemId: ${ids.itemId}, shopId: ${ids.shopId}, page: 1, limit: 1) {
        nodes {
          itemId
          shopId
          productName
          productLink
          offerLink
          imageUrl
          priceMin
          priceMax
          priceDiscountRate
          sales
          ratingStar
          commissionRate
          shopName
        }
      }
    }
  `;
  const payload = JSON.stringify({ query });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const authorization = createAffiliateAuthorization(
    appId,
    secret,
    timestamp,
    payload,
  );

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authorization,
      },
      body: payload,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ShopeeResolveError(502, "Unable to connect to Shopee Affiliate API.");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new ShopeeResolveError(502, "Shopee Affiliate API returned an invalid response.");
  }

  if (!response.ok || !result || result.errors) {
    throw new ShopeeResolveError(502, "Shopee Affiliate API rejected the request.");
  }

  const nodes = result.data?.productOfferV2?.nodes;
  if (!Array.isArray(nodes)) {
    throw new ShopeeResolveError(502, "Shopee Affiliate API returned an invalid product list.");
  }

  const product = nodes.find(
    (node) =>
      node &&
      String(node.itemId) === ids.itemId &&
      String(node.shopId) === ids.shopId,
  );

  if (!product) {
    throw new ShopeeResolveError(404, "The product was not found in Shopee Affiliate.");
  }

  return product;
}

async function resolveShopeeProduct(value) {
  const originalUrl = parseShopeeUrl(value).toString();
  const inputHost = new URL(originalUrl).hostname.toLowerCase();
  const productUrl = shortShopeeHosts.has(inputHost)
    ? await followShopeeShortUrl(originalUrl)
    : new URL(originalUrl);
  const ids = extractShopeeProductIds(productUrl);
  const product = await fetchAffiliateProduct(ids);

  return normalizeProduct(product, ids, originalUrl);
}

module.exports = {
  ShopeeResolveError,
  createAffiliateAuthorization,
  extractShopeeProductIds,
  normalizeProduct,
  parseShopeeUrl,
  resolveShopeeProduct,
};
