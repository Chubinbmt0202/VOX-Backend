const express = require("express");
const { authenticate } = require("../../shared/middleware/authenticate");
const {
  resolveShopeeProduct,
  ShopeeResolveError,
} = require("./shopeeAffiliate.service");

const router = express.Router();

router.post("/products/resolve", authenticate, async (request, response, next) => {
  const body =
    request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body
      : {};

  try {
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
