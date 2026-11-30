-- Add Instagram Login as an OAuth state provider.
ALTER TYPE "MetaOAuthProvider" ADD VALUE 'INSTAGRAM';

-- Keep one stored account per platform identity.
CREATE UNIQUE INDEX "social_accounts_platform_platform_user_id_key"
ON "social_accounts"("platform", "platform_user_id");
