-- Add trial credit columns to organizations (preserving existing organizations without duplicate allocation)
ALTER TABLE "organizations"
ADD COLUMN IF NOT EXISTS "trial_status" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN IF NOT EXISTS "trial_total_credits" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN IF NOT EXISTS "trial_used_credits" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "trial_allocated_at" TIMESTAMP(3);

-- Create trial credit ledger with unique call_attempt_id for idempotent deduction
CREATE TABLE IF NOT EXISTS "trial_credit_transactions" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "call_attempt_id" TEXT,
    "credit_delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_credit_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "trial_credit_transactions_call_attempt_id_key" ON "trial_credit_transactions"("call_attempt_id");
CREATE INDEX IF NOT EXISTS "trial_credit_transactions_organization_id_created_at_idx" ON "trial_credit_transactions"("organization_id", "created_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trial_credit_transactions_organization_id_fkey'
  ) THEN
    ALTER TABLE "trial_credit_transactions"
    ADD CONSTRAINT "trial_credit_transactions_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
