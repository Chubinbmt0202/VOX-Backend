const express = require("express");
const { authenticate } = require("../../shared/middleware/authenticate");
const { prisma } = require("../../shared/config/database");
const {
  normalizeManualShopeeProduct,
  resolveShopeeProduct,
  ShopeeResolveError,
} = require("./shopeeAffiliate.service");

const router = express.Router();

function serializeSavedProduct(product) {
  return {
    id: product.id,
    itemId: product.itemId,
    shopId: product.shopId,
    productUrl: product.productUrl,
    name: product.name,
    imageUrl: product.imageUrl,
    images: product.images,
    price: Number(product.price),
    originalPrice:
      product.originalPrice === null ? null : Number(product.originalPrice),
    discountPercent:
      product.discountPercent === null
        ? null
        : Number(product.discountPercent),
    commissionRate:
      product.commissionRate === null ? null : Number(product.commissionRate),
    commissionAmount:
      product.commissionAmount === null
        ? null
        : Number(product.commissionAmount),
    sales: product.sales,
    rating: product.rating === null ? null : Number(product.rating),
    shopName: product.shopName,
    affiliateShortUrl: product.affiliateShortUrl,
    subId1: product.subId1,
    subId2: product.subId2,
    subId3: product.subId3,
    subId4: product.subId4,
    isPosted: product.isPosted,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function productCreateData(userId, product) {
  return {
    userId,
    itemId: product.itemId,
    shopId: product.shopId,
    productUrl: product.productUrl,
    name: product.name,
    imageUrl: product.imageUrl,
    images: product.images,
    price: product.price,
    originalPrice: product.originalPrice,
    discountPercent: product.discountPercent,
    commissionRate: product.commissionRate,
    commissionAmount: product.commissionAmount,
    sales: product.sales,
    rating: product.rating,
    shopName: product.shopName,
    affiliateShortUrl: product.affiliateShortUrl,
    subId1: product.subId1,
    subId2: product.subId2,
    subId3: product.subId3,
    subId4: product.subId4,
  };
}

router.get("/products", authenticate, async (request, response, next) => {
  try {
    const products = await prisma.shopeeProduct.findMany({
      where: { userId: request.user.id },
      orderBy: { createdAt: "desc" },
    });

    return response.json({
      products: products.map(serializeSavedProduct),
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/products", authenticate, async (request, response, next) => {
  const body =
    request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body
      : {};

  try {
    const product = normalizeManualShopeeProduct(body);
    const savedProduct = await prisma.shopeeProduct.create({
      data: productCreateData(request.user.id, product),
    });

    return response.status(201).json({
      product: serializeSavedProduct(savedProduct),
    });
  } catch (error) {
    if (error instanceof ShopeeResolveError) {
      return response.status(error.status).json({
        error: { message: error.message },
      });
    }

    return next(error);
  }
});

router.post("/products/resolve", authenticate, async (request, response, next) => {
  const body =
    request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body
      : {};
  const isManualSubmission = [
    "source",
    "itemId",
    "shopId",
    "name",
    "imageUrl",
    "images",
    "price",
    "originalPrice",
    "commissionRate",
    "commissionAmount",
    "sales",
    "rating",
    "shopName",
    "affiliateShortUrl",
    "subId1",
    "subId2",
    "subId3",
    "subId4",
  ].some((field) => Object.hasOwn(body, field));

  try {
    if (isManualSubmission) {
      const product = normalizeManualShopeeProduct(body);
      const savedProduct = await prisma.shopeeProduct.create({
        data: productCreateData(request.user.id, product),
      });
      return response.status(201).json({
        product: serializeSavedProduct(savedProduct),
      });
    }

    const product = await resolveShopeeProduct(body.url);
    return response.json(product);
  } catch (error) {
    if (error instanceof ShopeeResolveError) {
      return response.status(error.status).json({
        error: { message: error.message },
      });
    }

    return next(error);
  }
});

module.exports = router;
