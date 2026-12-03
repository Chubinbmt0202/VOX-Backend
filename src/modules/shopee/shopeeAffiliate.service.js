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

function parseManualNumber(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER, integer = false } = {}) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    throw new ShopeeResolveError(400, `Field '${field}' has an invalid value.`);
  }

  return value;
}

function parseOptionalHttpsUrl(value, field) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  if (typeof value !== "string" || value.length > 2048) {
    throw new ShopeeResolveError(400, `Field '${field}' must be a valid HTTPS URL.`);
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ShopeeResolveError(400, `Field '${field}' must be a valid HTTPS URL.`);
  }

  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ShopeeResolveError(400, `Field '${field}' must be a valid HTTPS URL.`);
  }

  return url.toString();
}

function normalizeManualShopeeProduct(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ShopeeResolveError(400, "A product object is required.");
  }
  if (input.source !== undefined && input.source !== "manual") {
    throw new ShopeeResolveError(400, "Field 'source' must be 'manual'.");
  }

  const productUrl = parseShopeeUrl(input.url).toString();
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.trim().length > 500
  ) {
    throw new ShopeeResolveError(400, "Field 'name' must contain 1 to 500 characters.");
  }

  const imageUrls = input.images === undefined
    ? []
    : input.images;
  if (
    !Array.isArray(imageUrls) ||
    imageUrls.length > 10 ||
    imageUrls.some((image) => typeof image !== "string" || !image.trim())
  ) {
    throw new ShopeeResolveError(400, "Field 'images' must contain at most 10 image URLs.");
  }

  const images = imageUrls.map((image, index) =>
    parseOptionalHttpsUrl(image, `images[${index}]`),
  );
  const imageUrl = parseOptionalHttpsUrl(input.imageUrl, "imageUrl") || images[0];
  if (!imageUrl) {
    throw new ShopeeResolveError(400, "Provide 'imageUrl' or at least one entry in 'images'.");
  }
  if (images.length === 0) {
    images.push(imageUrl);
  } else if (!images.includes(imageUrl)) {
    images.unshift(imageUrl);
  }

  const maxCurrencyValue = 999999999999.99;
  const price = parseManualNumber(input.price, "price", {
    max: maxCurrencyValue,
  });
  if (price === null) {
    throw new ShopeeResolveError(400, "Field 'price' is required.");
  }

  const originalPrice = parseManualNumber(input.originalPrice, "originalPrice", {
    max: maxCurrencyValue,
  });
  const discountPercent = parseManualNumber(
    input.discountPercent,
    "discountPercent",
    { max: 100 },
  );
  const commissionRate = parseManualNumber(
    input.commissionRate,
    "commissionRate",
    { max: 100 },
  );
  const commissionAmount = parseManualNumber(
    input.commissionAmount,
    "commissionAmount",
    { max: maxCurrencyValue },
  );
  const sales = parseManualNumber(input.sales, "sales", {
    max: 2147483647,
    integer: true,
  });
  const rating = parseManualNumber(input.rating, "rating", {
    max: 5,
  });

  if (originalPrice !== null && originalPrice < price) {
    throw new ShopeeResolveError(400, "Field 'originalPrice' cannot be lower than 'price'.");
  }
  if (
    typeof input.shopName === "string" &&
    input.shopName.length > 200
  ) {
    throw new ShopeeResolveError(400, "Field 'shopName' cannot exceed 200 characters.");
  }
  if (
    input.shopName !== undefined &&
    input.shopName !== null &&
    typeof input.shopName !== "string"
  ) {
    throw new ShopeeResolveError(400, "Field 'shopName' must be a string.");
  }

  const subIds = {};
  for (const field of ["subId1", "subId2", "subId3", "subId4"]) {
    const value = input[field];
    if (value === undefined || value === null || value === "") {
      subIds[field] = null;
      continue;
    }

    if (typeof value !== "string" || value.trim().length > 255) {
      throw new ShopeeResolveError(
        400,
        `Field '${field}' must be a string of at most 255 characters.`,
      );
    }

    subIds[field] = value.trim() || null;
  }

  const affiliateShortUrl =
    parseOptionalHttpsUrl(input.affiliateShortUrl, "affiliateShortUrl");
  if (affiliateShortUrl) {
    const affiliateHost = new URL(affiliateShortUrl).hostname.toLowerCase();
    if (!shortShopeeHosts.has(affiliateHost)) {
      throw new ShopeeResolveError(
        400,
        "Field 'affiliateShortUrl' must use s.shopee.vn or shope.ee.",
      );
    }
  }

  let ids = { itemId: null, shopId: null };
  try {
    ids = extractShopeeProductIds(new URL(productUrl));
  } catch (error) {
    if (!(error instanceof ShopeeResolveError)) {
      throw error;
    }
  }

  for (const field of ["itemId", "shopId"]) {
    if (input[field] !== undefined && input[field] !== null) {
      if (
        typeof input[field] !== "string" &&
        (!Number.isSafeInteger(input[field]) || input[field] < 0)
      ) {
        throw new ShopeeResolveError(400, `Field '${field}' must be a string or number.`);
      }

      const value = String(input[field]);
      if (!/^\d{1,20}$/.test(value)) {
        throw new ShopeeResolveError(400, `Field '${field}' must contain numeric digits.`);
      }
      ids[field] = value;
    }
  }

  const calculatedDiscount =
    originalPrice !== null && originalPrice > 0
      ? Math.round(((originalPrice - price) / originalPrice) * 10000) / 100
      : null;
  const calculatedCommission =
    commissionRate !== null
      ? Math.round(((price * commissionRate) / 100 + Number.EPSILON) * 100) /
        100
      : null;

  return {
    itemId: ids.itemId,
    shopId: ids.shopId,
    name: input.name.trim(),
    imageUrl,
    images,
    price,
    originalPrice,
    discountPercent: discountPercent ?? calculatedDiscount,
    commissionRate,
    commissionAmount: commissionAmount ?? calculatedCommission,
    sales,
    rating,
    shopName: input.shopName?.trim() || null,
    productUrl,
    affiliateShortUrl:
      affiliateShortUrl ||
      (shortShopeeHosts.has(new URL(productUrl).hostname.toLowerCase())
        ? productUrl
        : null),
    ...subIds,
    source: "manual",
  };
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
  normalizeManualShopeeProduct,
  normalizeProduct,
  parseShopeeUrl,
  resolveShopeeProduct,
};
