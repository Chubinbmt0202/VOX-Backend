/*
  Warnings:

  - You are about to drop the column `externalAccountId` on the `MetaConnection` table. All the data in the column will be lost.
  - You are about to drop the column `externalAccountName` on the `MetaConnection` table. All the data in the column will be lost.
  - You are about to drop the column `platform` on the `MetaConnection` table. All the data in the column will be lost.
  - Added the required column `provider` to the `MetaConnection` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "MetaOAuthProvider" AS ENUM ('FACEBOOK', 'THREADS');

-- DropIndex
DROP INDEX "MetaConnection_platform_externalAccountId_key";

-- DropIndex
DROP INDEX "MetaConnection_userId_idx";

-- AlterTable
ALTER TABLE "MetaConnection" DROP COLUMN "externalAccountId",
DROP COLUMN "externalAccountName",
DROP COLUMN "platform",
ADD COLUMN     "provider" "MetaOAuthProvider" NOT NULL;

-- CreateTable
CREATE TABLE "MetaAccount" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "platform" "MetaPlatform" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "externalAccountName" TEXT NOT NULL,
    "accessTokenEncrypted" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetaAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MetaAccount_connectionId_idx" ON "MetaAccount"("connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "MetaAccount_connectionId_platform_externalAccountId_key" ON "MetaAccount"("connectionId", "platform", "externalAccountId");

-- CreateIndex
CREATE INDEX "MetaConnection_userId_provider_idx" ON "MetaConnection"("userId", "provider");

-- AddForeignKey
ALTER TABLE "MetaAccount" ADD CONSTRAINT "MetaAccount_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "MetaConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
