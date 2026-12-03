CREATE TABLE "ShopeeProduct" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT,
    "shopId" TEXT,
    "productUrl" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "images" TEXT[] NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "originalPrice" DECIMAL(14,2),
    "discountPercent" DECIMAL(5,2),
    "commissionRate" DECIMAL(7,4),
    "commissionAmount" DECIMAL(14,2),
    "sales" INTEGER,
    "rating" DECIMAL(3,2),
    "shopName" TEXT,
    "affiliateShortUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopeeProduct_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ShopeeProduct_userId_createdAt_idx"
ON "ShopeeProduct"("userId", "createdAt");

CREATE INDEX "ShopeeProduct_userId_itemId_shopId_idx"
ON "ShopeeProduct"("userId", "itemId", "shopId");

ALTER TABLE "ShopeeProduct"
ADD CONSTRAINT "ShopeeProduct_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
