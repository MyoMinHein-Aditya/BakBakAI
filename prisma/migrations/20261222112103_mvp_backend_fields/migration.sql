-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "language_code" TEXT,
ADD COLUMN     "metadata" JSONB;

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "event_type" TEXT,
ADD COLUMN     "language_code" TEXT,
ADD COLUMN     "script_template" TEXT,
ADD COLUMN     "venue_address" TEXT;

-- AlterTable
ALTER TABLE "guests" ADD COLUMN     "is_eligible" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "rsvps" ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "reviewed_by_user_id" TEXT;

-- AlterTable
ALTER TABLE "voice_profiles" ADD COLUMN     "gender" TEXT;

-- CreateIndex
CREATE INDEX "guests_event_id_is_eligible_deleted_at_idx" ON "guests"("event_id", "is_eligible", "deleted_at");
