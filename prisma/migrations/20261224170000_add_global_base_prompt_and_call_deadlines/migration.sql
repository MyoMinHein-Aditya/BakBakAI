-- CreateTable: Mandatory, versioned Global Base System Prompt (Layer 1)
CREATE TABLE "global_base_prompts" (
    "id" TEXT NOT NULL,
    "prompt_key" TEXT NOT NULL,
    "prompt_content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "global_base_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "global_base_prompts_prompt_key_version_key" ON "global_base_prompts"("prompt_key", "version");

-- CreateIndex
CREATE INDEX "global_base_prompts_prompt_key_is_active_idx" ON "global_base_prompts"("prompt_key", "is_active");

-- AlterTable: Add prompt version traceability and persisted 60s call deadline fields to call_attempts
ALTER TABLE "call_attempts"
ADD COLUMN "answered_at" TIMESTAMP(3),
ADD COLUMN "deadline_at" TIMESTAMP(3),
ADD COLUMN "termination_reason" TEXT,
ADD COLUMN "global_prompt_key" TEXT,
ADD COLUMN "global_prompt_version" INTEGER,
ADD COLUMN "event_prompt_version" INTEGER,
ADD COLUMN "agent_gender" TEXT;
