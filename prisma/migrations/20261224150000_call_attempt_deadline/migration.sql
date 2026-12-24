ALTER TABLE "call_attempts" ADD COLUMN "answered_at" TIMESTAMP(3);
ALTER TABLE "call_attempts" ADD COLUMN "deadline_at" TIMESTAMP(3);
ALTER TABLE "call_attempts" ADD COLUMN "end_reason" TEXT;
CREATE INDEX "call_attempts_deadline_at_idx" ON "call_attempts"("deadline_at");
