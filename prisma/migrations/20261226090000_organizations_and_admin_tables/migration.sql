-- Organizations and the super-admin tables were added to schema.prisma without a migration,
-- so 20261226095000_trial_credits failed on an empty database. This fills the gap.
-- Every statement is skipped when the object already exists (databases set up with "db push").
-- The trial columns and trial_credit_transactions are left to the trial_credits migration.

DO $$ BEGIN
  CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "OrganizationMemberRole" AS ENUM ('ORGANIZATION_ADMIN', 'ORGANIZATION_USER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "organization_id" TEXT;

CREATE TABLE IF NOT EXISTS "organizations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "billing_status" TEXT NOT NULL DEFAULT 'TRIAL',
    "service_enabled" BOOLEAN NOT NULL DEFAULT true,
    "test_mode_enabled" BOOLEAN NOT NULL DEFAULT true,
    "test_call_limit" INTEGER NOT NULL DEFAULT 2,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "owner_id" TEXT NOT NULL,
    "last_active_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "organization_members" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "OrganizationMemberRole" NOT NULL DEFAULT 'ORGANIZATION_ADMIN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "platform_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "provider_rate_cards" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "rate_paise" DOUBLE PRECISION NOT NULL,
    "gst_percent" DOUBLE PRECISION NOT NULL DEFAULT 18,
    "source" TEXT NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_rate_cards_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "call_cost_records" (
    "id" TEXT NOT NULL,
    "call_attempt_id" TEXT NOT NULL,
    "organization_id" TEXT,
    "event_id" TEXT,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "exotel_units" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "exotel_cost_paise" INTEGER,
    "stt_units" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "stt_cost_paise" INTEGER,
    "llm_tokens" INTEGER NOT NULL DEFAULT 0,
    "llm_cost_paise" INTEGER,
    "tts_chars" INTEGER NOT NULL DEFAULT 0,
    "tts_cost_paise" INTEGER,
    "tax_paise" INTEGER NOT NULL DEFAULT 0,
    "estimated_provider_cost_paise" INTEGER,
    "reconciled_provider_cost_paise" INTEGER,
    "customer_charge_paise" INTEGER NOT NULL DEFAULT 0,
    "gross_margin_paise" INTEGER,
    "reconciliation_status" TEXT NOT NULL DEFAULT 'ESTIMATED',
    "rate_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_cost_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "organization_invoices" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "usage_paise" INTEGER NOT NULL DEFAULT 0,
    "gst_paise" INTEGER NOT NULL DEFAULT 0,
    "total_payable_paise" INTEGER NOT NULL DEFAULT 0,
    "amount_paid_paise" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "verified_payment_ref" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_invoices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "admin_notifications" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "organizations_slug_key" ON "organizations"("slug");

CREATE INDEX IF NOT EXISTS "organizations_status_deleted_at_idx" ON "organizations"("status", "deleted_at");

CREATE INDEX IF NOT EXISTS "organizations_owner_id_idx" ON "organizations"("owner_id");

CREATE INDEX IF NOT EXISTS "organizations_last_active_at_idx" ON "organizations"("last_active_at");

CREATE INDEX IF NOT EXISTS "organization_members_user_id_idx" ON "organization_members"("user_id");

CREATE INDEX IF NOT EXISTS "organization_members_organization_id_role_idx" ON "organization_members"("organization_id", "role");

CREATE UNIQUE INDEX IF NOT EXISTS "organization_members_organization_id_user_id_key" ON "organization_members"("organization_id", "user_id");

CREATE INDEX IF NOT EXISTS "provider_rate_cards_provider_service_is_active_idx" ON "provider_rate_cards"("provider", "service", "is_active");

CREATE UNIQUE INDEX IF NOT EXISTS "call_cost_records_call_attempt_id_key" ON "call_cost_records"("call_attempt_id");

CREATE INDEX IF NOT EXISTS "call_cost_records_organization_id_is_demo_created_at_idx" ON "call_cost_records"("organization_id", "is_demo", "created_at");

CREATE INDEX IF NOT EXISTS "call_cost_records_reconciliation_status_idx" ON "call_cost_records"("reconciliation_status");

CREATE UNIQUE INDEX IF NOT EXISTS "organization_invoices_invoice_number_key" ON "organization_invoices"("invoice_number");

CREATE INDEX IF NOT EXISTS "organization_invoices_organization_id_is_demo_status_idx" ON "organization_invoices"("organization_id", "is_demo", "status");

CREATE INDEX IF NOT EXISTS "admin_notifications_is_read_created_at_idx" ON "admin_notifications"("is_read", "created_at");

CREATE INDEX IF NOT EXISTS "events_organization_id_deleted_at_idx" ON "events"("organization_id", "deleted_at");

DO $$ BEGIN
  ALTER TABLE "organizations" ADD CONSTRAINT "organizations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "events" ADD CONSTRAINT "events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
