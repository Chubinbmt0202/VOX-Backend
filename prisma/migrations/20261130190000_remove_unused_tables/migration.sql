-- Remove tables and types that are not part of the core data model.
DROP TABLE IF EXISTS "MetaOAuthState";
DROP TABLE IF EXISTS "social_accounts";

DROP TYPE IF EXISTS "SocialAccountStatus";
DROP TYPE IF EXISTS "SocialPlatform";
