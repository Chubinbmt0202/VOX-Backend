-- CreateEnum
CREATE TYPE "SocialPlatform" AS ENUM ('instagram', 'threads');

-- CreateEnum
CREATE TYPE "SocialAccountStatus" AS ENUM ('connected', 'expired');

-- CreateTable
CREATE TABLE "social_accounts" (
    "id" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "platform_user_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "access_token" TEXT NOT NULL,
    "token_expires_at" TIMESTAMP(3),
    "status" "SocialAccountStatus" NOT NULL DEFAULT 'connected',

    CONSTRAINT "social_accounts_pkey" PRIMARY KEY ("id")
);
