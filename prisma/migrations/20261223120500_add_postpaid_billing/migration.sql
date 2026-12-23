-- CreateEnum
CREATE TYPE "BillingStatus" AS ENUM ('PENDING', 'BILLED', 'VOID');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('PENDING_RECONCILIATION', 'RECONCILED');

-- CreateEnum
CREATE TYPE "LedgerTransactionType" AS ENUM (
  'CALL_USAGE_CHARGE',
  'PROVIDER_COST',
  'GST_CHARGE',
  'PAYMENT_RECEIVED',
  'CREDIT_NOTE',
  'BILLING_ADJUSTMENT',
  'REFUND',
  'INVOICE_GENERATED',
  'INVOICE_PAID'
);

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM (
  'DRAFT',
  'FINALIZED',
  'UNPAID',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'VOID'
);

-- CreateTable
CREATE TABLE "rate_cards" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "rate_paise_per_min" INTEGER NOT NULL DEFAULT 500,
  "gst_bps" INTEGER NOT NULL DEFAULT 1800,
  "sac_code" TEXT,
  "effective_from" TIMESTAMP(3) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
  "id" TEXT NOT NULL,
  "invoice_number" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "period_start" TIMESTAMP(3) NOT NULL,
  "period_end" TIMESTAMP(3) NOT NULL,
  "total_calls" INTEGER NOT NULL DEFAULT 0,
  "total_billable_secs" INTEGER NOT NULL DEFAULT 0,
  "usage_subtotal_paise" INTEGER NOT NULL DEFAULT 0,
  "gst_paise" INTEGER NOT NULL DEFAULT 0,
  "total_payable_paise" INTEGER NOT NULL DEFAULT 0,
  "amount_paid_paise" INTEGER NOT NULL DEFAULT 0,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'UNPAID',
  "due_date" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_usage_records" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "guest_id" TEXT NOT NULL,
  "call_job_id" TEXT NOT NULL,
  "call_attempt_id" TEXT NOT NULL,
  "provider_execution_id" TEXT NOT NULL,
  "invoice_id" TEXT,
  "completed_at" TIMESTAMP(3) NOT NULL,
  "billable_seconds" INTEGER NOT NULL,
  "billable_minutes_x100" INTEGER NOT NULL,
  "rate_paise_per_min" INTEGER NOT NULL,
  "customer_charge_paise" INTEGER NOT NULL,
  "gst_bps" INTEGER NOT NULL,
  "gst_paise" INTEGER NOT NULL,
  "total_payable_paise" INTEGER NOT NULL,
  "provider_cost_paise" INTEGER,
  "billing_status" "BillingStatus" NOT NULL DEFAULT 'PENDING',
  "reconciliation_status" "ReconciliationStatus" NOT NULL DEFAULT 'PENDING_RECONCILIATION',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "call_usage_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "transaction_type" "LedgerTransactionType" NOT NULL,
  "debit_paise" INTEGER NOT NULL DEFAULT 0,
  "credit_paise" INTEGER NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "reference_type" TEXT NOT NULL,
  "reference_id" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_line_items" (
  "id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "event_title" TEXT NOT NULL,
  "calls_count" INTEGER NOT NULL,
  "billable_seconds" INTEGER NOT NULL,
  "usage_charge_paise" INTEGER NOT NULL,
  "gst_paise" INTEGER NOT NULL,
  "total_paise" INTEGER NOT NULL,
  CONSTRAINT "invoice_line_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_records" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "amount_paise" INTEGER NOT NULL,
  "method" TEXT NOT NULL,
  "reference_no" TEXT NOT NULL,
  "notes" TEXT,
  "paid_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_records_pkey" PRIMARY KEY ("id")
);

-- Indexes & Uniques
CREATE INDEX "rate_cards_is_active_effective_from_idx" ON "rate_cards"("is_active", "effective_from");
CREATE UNIQUE INDEX "invoices_invoice_number_key" ON "invoices"("invoice_number");
CREATE UNIQUE INDEX "invoices_user_id_period_start_period_end_key" ON "invoices"("user_id", "period_start", "period_end");
CREATE INDEX "invoices_user_id_status_idx" ON "invoices"("user_id", "status");
CREATE UNIQUE INDEX "call_usage_records_call_attempt_id_key" ON "call_usage_records"("call_attempt_id");
CREATE UNIQUE INDEX "call_usage_records_provider_execution_id_key" ON "call_usage_records"("provider_execution_id");
CREATE INDEX "call_usage_records_user_id_billing_status_completed_at_idx" ON "call_usage_records"("user_id", "billing_status", "completed_at");
CREATE INDEX "call_usage_records_user_id_event_id_idx" ON "call_usage_records"("user_id", "event_id");
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key_key" ON "ledger_transactions"("idempotency_key");
CREATE INDEX "ledger_transactions_user_id_created_at_idx" ON "ledger_transactions"("user_id", "created_at");
CREATE INDEX "ledger_transactions_reference_type_reference_id_idx" ON "ledger_transactions"("reference_type", "reference_id");
CREATE INDEX "invoice_line_items_invoice_id_idx" ON "invoice_line_items"("invoice_id");
CREATE UNIQUE INDEX "payment_records_reference_no_key" ON "payment_records"("reference_no");
CREATE INDEX "payment_records_user_id_invoice_id_idx" ON "payment_records"("user_id", "invoice_id");

-- Foreign Keys
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_usage_records" ADD CONSTRAINT "call_usage_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_usage_records" ADD CONSTRAINT "call_usage_records_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_line_items" ADD CONSTRAINT "invoice_line_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
