const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const { after, test } = require("node:test");

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
}

const secret = "shopee-route-test-jwt-secret-at-least-32-characters";
process.env.JWT_SECRET = secret;

const { prisma } = require("../src/shared/config/database");
const app = require("../src/app");

const originalFetch = globalThis.fetch;
const originalFindUnique = prisma.user.findUnique;
const originalProductCreate = prisma.shopeeProduct.create;
const originalProductFindMany = prisma.shopeeProduct.findMany;
const token = jwt.sign(
  { tokenVersion: 0 },
  secret,
  {
    algorithm: "HS256",
    audience: "vox-api",
    expiresIn: "1h",
    issuer: "vox-backend",
    subject: "user-123",
  },
);

after(() => {
  globalThis.fetch = originalFetch;
  prisma.user.findUnique = originalFindUnique;
  prisma.shopeeProduct.create = originalProductCreate;
  prisma.shopeeProduct.findMany = originalProductFindMany;
});

function postJson(server, path, body, authToken) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      },
      (response) => {
        let responseBody = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          responseBody += chunk;
        });
        response.on("end", () => {
          resolve({
            status: response.statusCode,
            body: JSON.parse(responseBody),
          });
        });
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
}

function getJson(server, path, authToken) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      },
      (response) => {
        let responseBody = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          responseBody += chunk;
        });
        response.on("end", () => {
          resolve({
            status: response.statusCode,
            body: JSON.parse(responseBody),
          });
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}

test("list endpoint returns products belonging to the authenticated user", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  prisma.user.findUnique = async () => ({
    id: "user-123",
    status: "ACTIVE",
    tokenVersion: 0,
  });
  let findManyQuery;
  const createdAt = new Date("2026-12-03T12:00:00.000Z");
  prisma.shopeeProduct.findMany = async (query) => {
    findManyQuery = query;
    return [
      {
        id: "product-123",
        itemId: "23456789012",
        shopId: "123456789",
        productUrl: "https://shopee.vn/product/123456789/23456789012",
        name: "Jacket",
        imageUrl: "https://images.example.test/jacket.jpg",
        images: ["https://images.example.test/jacket.jpg"],
        price: "249000.00",
        originalPrice: "399000.00",
        discountPercent: "37.59",
        commissionRate: "12.5000",
        commissionAmount: "31125.00",
        sales: 1540,
        rating: "4.90",
        shopName: "Shop",
        affiliateShortUrl: null,
        subId1: "threads",
        subId2: "camp_summer26",
        subId3: "post_98765",
        subId4: "bio",
        isPosted: true,
        createdAt,
        updatedAt: createdAt,
      },
    ];
  };

  try {
    const response = await getJson(server, "/api/shopee/products", token);

    assert.equal(response.status, 200);
    assert.deepEqual(findManyQuery, {
      where: { userId: "user-123" },
      orderBy: { createdAt: "desc" },
    });
    assert.deepEqual(response.body.products, [
      {
        id: "product-123",
        itemId: "23456789012",
        shopId: "123456789",
        productUrl: "https://shopee.vn/product/123456789/23456789012",
        name: "Jacket",
        imageUrl: "https://images.example.test/jacket.jpg",
        images: ["https://images.example.test/jacket.jpg"],
        price: 249000,
        originalPrice: 399000,
        discountPercent: 37.59,
        commissionRate: 12.5,
        commissionAmount: 31125,
        sales: 1540,
        rating: 4.9,
        shopName: "Shop",
        affiliateShortUrl: null,
        subId1: "threads",
        subId2: "camp_summer26",
        subId3: "post_98765",
        subId4: "bio",
        isPosted: true,
        createdAt: createdAt.toISOString(),
        updatedAt: createdAt.toISOString(),
      },
    ]);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("resolve endpoint saves manual product data and sub IDs without affiliate credentials", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  prisma.user.findUnique = async () => ({
    id: "user-123",
    status: "ACTIVE",
    tokenVersion: 0,
  });
  let createQuery;
  const createdAt = new Date("2026-12-03T12:00:00.000Z");
  prisma.shopeeProduct.create = async (query) => {
    createQuery = query;
    return {
      id: "product-456",
      ...query.data,
      isPosted: false,
      createdAt,
      updatedAt: createdAt,
    };
  };
  globalThis.fetch = async () => {
    throw new Error("Manual product submission must not call an upstream service.");
  };

  try {
    const response = await postJson(
      server,
      "/api/shopee/products/resolve",
      {
        url: "https://shopee.vn/product/123456789/23456789012",
        name: "Product",
        imageUrl: "https://images.example.test/product.jpg",
        images: [
          "https://images.example.test/product.jpg",
          "https://images.example.test/product-back.jpg",
        ],
        price: 249000,
        originalPrice: 399000,
        commissionRate: 12.5,
        sales: 1540,
        rating: 4.9,
        shopName: "Shop",
        affiliateShortUrl: "https://s.shopee.vn/abc123",
        subId1: "threads",
        subId2: "camp_summer26",
        subId3: "post_98765",
        subId4: "bio",
      },
      token,
    );

    assert.equal(response.status, 201);
    assert.equal(createQuery.data.userId, "user-123");
    assert.deepEqual(
      [
        createQuery.data.subId1,
        createQuery.data.subId2,
        createQuery.data.subId3,
        createQuery.data.subId4,
      ],
      ["threads", "camp_summer26", "post_98765", "bio"],
    );
    assert.deepEqual(
      [
        response.body.product.subId1,
        response.body.product.subId2,
        response.body.product.subId3,
        response.body.product.subId4,
      ],
      ["threads", "camp_summer26", "post_98765", "bio"],
    );
    assert.equal(response.body.product.name, "Product");
    assert.equal(response.body.product.price, 249000);
    assert.equal(response.body.product.isPosted, false);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("save endpoint persists a validated product for the authenticated user", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  prisma.user.findUnique = async () => ({
    id: "user-123",
    status: "ACTIVE",
    tokenVersion: 0,
  });
  let createQuery;
  const now = new Date("2026-12-03T12:00:00.000Z");
  prisma.shopeeProduct.create = async (query) => {
    createQuery = query;
    return {
      id: "product-123",
      ...query.data,
      price: "249000.00",
      originalPrice: "399000.00",
      discountPercent: "37.59",
      commissionRate: "12.5000",
      commissionAmount: "31125.00",
      rating: "4.90",
      isPosted: false,
      createdAt: now,
      updatedAt: now,
    };
  };
  globalThis.fetch = async () => {
    throw new Error("Saving manual product data must not call an upstream service.");
  };

  try {
    const response = await postJson(
      server,
      "/api/shopee/products",
      {
        url: "https://shopee.vn/product/123456789/23456789012",
        name: "Jacket",
        imageUrl: "https://images.example.test/jacket.jpg",
        price: 249000,
        originalPrice: 399000,
        commissionRate: 12.5,
      },
      token,
    );

    assert.equal(response.status, 201);
    assert.equal(createQuery.data.userId, "user-123");
    assert.equal(createQuery.data.itemId, "23456789012");
    assert.equal(createQuery.data.shopId, "123456789");
    assert.deepEqual(response.body.product, {
      id: "product-123",
      itemId: "23456789012",
      shopId: "123456789",
      productUrl: "https://shopee.vn/product/123456789/23456789012",
      name: "Jacket",
      imageUrl: "https://images.example.test/jacket.jpg",
      images: ["https://images.example.test/jacket.jpg"],
      price: 249000,
      originalPrice: 399000,
      discountPercent: 37.59,
      commissionRate: 12.5,
      commissionAmount: 31125,
      sales: null,
      rating: 4.9,
      shopName: null,
      affiliateShortUrl: null,
      subId1: null,
      subId2: null,
      subId3: null,
      subId4: null,
      isPosted: false,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
