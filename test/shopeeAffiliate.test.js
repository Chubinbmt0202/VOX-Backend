const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  createAffiliateAuthorization,
  extractShopeeProductIds,
  normalizeManualShopeeProduct,
  resolveShopeeProduct,
  ShopeeResolveError,
} = require("../src/modules/shopee/shopeeAffiliate.service");

const originalFetch = globalThis.fetch;
const originalEnv = {
  appId: process.env.SHOPEE_AFFILIATE_APP_ID,
  secret: process.env.SHOPEE_AFFILIATE_APP_SECRET,
};

function setAffiliateCredentials() {
  process.env.SHOPEE_AFFILIATE_APP_ID = "test-app-id";
  process.env.SHOPEE_AFFILIATE_APP_SECRET = "test-app-secret";
}

function restoreEnvironment() {
  globalThis.fetch = originalFetch;
  if (originalEnv.appId === undefined) {
    delete process.env.SHOPEE_AFFILIATE_APP_ID;
  } else {
    process.env.SHOPEE_AFFILIATE_APP_ID = originalEnv.appId;
  }
  if (originalEnv.secret === undefined) {
    delete process.env.SHOPEE_AFFILIATE_APP_SECRET;
  } else {
    process.env.SHOPEE_AFFILIATE_APP_SECRET = originalEnv.secret;
  }
}

test("extracts product IDs from supported Shopee product URL formats", () => {
  assert.deepEqual(
    extractShopeeProductIds(
      new URL("https://shopee.vn/product/123456789/23456789012"),
    ),
    { shopId: "123456789", itemId: "23456789012" },
  );
  assert.deepEqual(
    extractShopeeProductIds(
      new URL("https://shopee.vn/a-product-i.123456789.23456789012"),
    ),
    { shopId: "123456789", itemId: "23456789012" },
  );
});

test("normalizes manually entered product information without network access", () => {
  const product = normalizeManualShopeeProduct({
    url: "https://shopee.vn/product/123456789/23456789012",
    name: "  Jacket  ",
    imageUrl: "https://images.example.test/jacket.jpg",
    images: ["https://images.example.test/jacket.jpg", "https://images.example.test/back.jpg"],
    price: 249000,
    originalPrice: 399000,
    commissionRate: 12.5,
    sales: 1540,
    rating: 4.9,
    shopName: "  Shop  ",
  });

  assert.deepEqual(product, {
    itemId: "23456789012",
    shopId: "123456789",
    name: "Jacket",
    imageUrl: "https://images.example.test/jacket.jpg",
    images: [
      "https://images.example.test/jacket.jpg",
      "https://images.example.test/back.jpg",
    ],
    price: 249000,
    originalPrice: 399000,
    discountPercent: 37.59,
    commissionRate: 12.5,
    commissionAmount: 31125,
    sales: 1540,
    rating: 4.9,
    shopName: "Shop",
    productUrl: "https://shopee.vn/product/123456789/23456789012",
    affiliateShortUrl: null,
    subId1: null,
    subId2: null,
    subId3: null,
    subId4: null,
    source: "manual",
  });
});

test("rejects incomplete or unsafe manually entered product data", () => {
  assert.throws(
    () =>
      normalizeManualShopeeProduct({
        url: "https://shopee.vn/product/123/456",
        name: "Jacket",
        imageUrl: "https://images.example.test/jacket.jpg",
      }),
    (error) => error instanceof ShopeeResolveError && error.status === 400,
  );
  assert.throws(
    () =>
      normalizeManualShopeeProduct({
        url: "https://example.com/product/123/456",
        name: "Jacket",
        imageUrl: "https://images.example.test/jacket.jpg",
        price: 100,
      }),
    (error) => error instanceof ShopeeResolveError && error.status === 400,
  );
  assert.throws(
    () =>
      normalizeManualShopeeProduct({
        url: "https://shopee.vn/product/123/456",
        name: "Jacket",
        imageUrl: "javascript:alert(1)",
        price: 100,
      }),
    (error) => error instanceof ShopeeResolveError && error.status === 400,
  );
});

test("rejects non-Shopee URLs before making a network request", async () => {
  globalThis.fetch = async () => {
    throw new Error("fetch should not be called");
  };

  try {
    await assert.rejects(
      resolveShopeeProduct("https://example.com/product/1/2"),
      (error) =>
        error instanceof ShopeeResolveError &&
        error.status === 400,
    );
  } finally {
    restoreEnvironment();
  }
});

test("queries Affiliate API and normalizes product information", async () => {
  setAffiliateCredentials();
  let requestOptions;
  globalThis.fetch = async (_url, options) => {
    requestOptions = options;
    return new Response(
      JSON.stringify({
        data: {
          productOfferV2: {
            nodes: [
              {
                itemId: "23456789012",
                shopId: "123456789",
                productName: "Jacket",
                productLink: "https://shopee.vn/product/123456789/23456789012",
                offerLink: "https://s.shopee.vn/affiliate-link",
                imageUrl: "https://down-vn.img.susercontent.com/file/image",
                priceMin: "249000",
                priceMax: "399000",
                priceDiscountRate: "0.38",
                sales: "1540",
                ratingStar: "4.9",
                commissionRate: "0.125",
                shopName: "Official Shop",
              },
            ],
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    const product = await resolveShopeeProduct(
      "https://shopee.vn/product/123456789/23456789012",
    );

    assert.equal(product.itemId, "23456789012");
    assert.equal(product.shopId, "123456789");
    assert.equal(product.name, "Jacket");
    assert.equal(product.price, 249000);
    assert.equal(product.discountPercent, 38);
    assert.equal(product.commissionRate, 12.5);
    assert.equal(product.commissionAmount, 31125);
    assert.equal(product.rating, 4.9);
    assert.equal(product.affiliateShortUrl, "https://s.shopee.vn/affiliate-link");

    const payload = requestOptions.body;
    const timestamp = requestOptions.headers.Authorization.match(
      /Timestamp=(\d+)/,
    )[1];
    assert.equal(
      requestOptions.headers.Authorization,
      createAffiliateAuthorization(
        "test-app-id",
        "test-app-secret",
        timestamp,
        payload,
      ),
    );
  } finally {
    restoreEnvironment();
  }
});

test("follows Shopee short links and rejects redirects outside Shopee", async () => {
  setAffiliateCredentials();
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));
    if (requestedUrls.length === 1) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: "https://shopee.vn/product/123456789/23456789012",
        },
      });
    }

    return new Response(
      JSON.stringify({
        data: { productOfferV2: { nodes: [] } },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    await assert.rejects(
      resolveShopeeProduct("https://s.shopee.vn/short"),
      (error) => error instanceof ShopeeResolveError && error.status === 404,
    );
    assert.equal(requestedUrls.length, 2);

    globalThis.fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "http://127.0.0.1/admin" },
      });
    await assert.rejects(
      resolveShopeeProduct("https://s.shopee.vn/short"),
      (error) => error instanceof ShopeeResolveError && error.status === 400,
    );
  } finally {
    restoreEnvironment();
  }
});
