-- AlterTable: Add structured host, contact, image, WhatsApp template, and event-specific JSON fields to events
ALTER TABLE "events"
ADD COLUMN "host_name" TEXT,
ADD COLUMN "contact_number" TEXT,
ADD COLUMN "event_image_url" TEXT,
ADD COLUMN "whatsapp_template" TEXT,
ADD COLUMN "event_specific_data" JSONB;

-- CreateTable: Centralized, versioned event-specific Base Prompts (Layer 2)
CREATE TABLE "event_base_prompts" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "prompt_name" TEXT NOT NULL,
    "prompt_content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_base_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_base_prompts_event_type_version_key" ON "event_base_prompts"("event_type", "version");

-- CreateIndex
CREATE INDEX "event_base_prompts_event_type_is_active_idx" ON "event_base_prompts"("event_type", "is_active");
