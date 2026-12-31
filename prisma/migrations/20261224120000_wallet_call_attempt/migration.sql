ALTER TABLE "wallet_transactions" ADD COLUMN "call_attempt_id" TEXT;
CREATE UNIQUE INDEX "wallet_transactions_call_attempt_id_key" ON "wallet_transactions"("call_attempt_id");
