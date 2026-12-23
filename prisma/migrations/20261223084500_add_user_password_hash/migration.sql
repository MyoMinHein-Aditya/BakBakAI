-- Additive migration: add optional password_hash for email/password auth alongside Google OAuth
ALTER TABLE "users" ADD COLUMN "password_hash" TEXT;
