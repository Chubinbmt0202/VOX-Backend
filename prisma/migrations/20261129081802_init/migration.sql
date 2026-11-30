/*
  Warnings:

  - You are about to drop the column `referralCode` on the `User` table. All the data in the column will be lost.
  - You are about to drop the column `role` on the `User` table. All the data in the column will be lost.
  - You are about to drop the `Campaign` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `Click` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `Conversion` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `PayoutRequest` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `TrackingLink` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `WalletLedger` table. If the table is not empty, all the data it contains will be lost.

*/
-- CreateEnum
CREATE TYPE "MetaPlatform" AS ENUM ('FACEBOOK_PAGE', 'INSTAGRAM_BUSINESS', 'THREADS');

-- CreateEnum
CREATE TYPE "MetaConnectionStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'REVOKED', 'ERROR');

-- DropForeignKey
ALTER TABLE "Click" DROP CONSTRAINT "Click_linkId_fkey";

-- DropForeignKey
ALTER TABLE "Conversion" DROP CONSTRAINT "Conversion_affiliateId_fkey";

-- DropForeignKey
ALTER TABLE "Conversion" DROP CONSTRAINT "Conversion_campaignId_fkey";

-- DropForeignKey
ALTER TABLE "Conversion" DROP CONSTRAINT "Conversion_linkId_fkey";

-- DropForeignKey
ALTER TABLE "PayoutRequest" DROP CONSTRAINT "PayoutRequest_userId_fkey";

-- DropForeignKey
ALTER TABLE "TrackingLink" DROP CONSTRAINT "TrackingLink_affiliateId_fkey";

-- DropForeignKey
ALTER TABLE "TrackingLink" DROP CONSTRAINT "TrackingLink_campaignId_fkey";

-- DropForeignKey
ALTER TABLE "WalletLedger" DROP CONSTRAINT "WalletLedger_userId_fkey";

-- DropIndex
DROP INDEX "User_referralCode_key";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "referralCode",
DROP COLUMN "role";

-- DropTable
DROP TABLE "Campaign";

-- DropTable
DROP TABLE "Click";

-- DropTable
DROP TABLE "Conversion";

-- DropTable
DROP TABLE "PayoutRequest";

-- DropTable
DROP TABLE "TrackingLink";

-- DropTable
DROP TABLE "WalletLedger";

-- DropEnum
DROP TYPE "CommissionType";

-- DropEnum
DROP TYPE "ConversionStatus";

-- DropEnum
DROP TYPE "LedgerEntryType";

-- DropEnum
DROP TYPE "PayoutStatus";

-- DropEnum
DROP TYPE "Role";

-- CreateTable
CREATE TABLE "MetaConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" "MetaPlatform" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "externalAccountName" TEXT NOT NULL,
    "accessTokenEncrypted" TEXT NOT NULL,
    "tokenExpiresAt" TIMESTAMP(3),
    "graphApiVersion" TEXT NOT NULL DEFAULT 'v21.0',
    "scopes" TEXT[],
    "status" "MetaConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetaConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MetaConnection_userId_idx" ON "MetaConnection"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "MetaConnection_platform_externalAccountId_key" ON "MetaConnection"("platform", "externalAccountId");

-- AddForeignKey
ALTER TABLE "MetaConnection" ADD CONSTRAINT "MetaConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
