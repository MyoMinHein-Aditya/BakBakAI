-- CreateEnum
CREATE TYPE "AgentProvisioningStatus" AS ENUM ('PENDING', 'PROVISIONING', 'PROVISIONED', 'FAILED');

-- CreateTable
CREATE TABLE "event_agents" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_agent_id" TEXT,
    "agent_name" TEXT NOT NULL,
    "voice_pack" TEXT NOT NULL DEFAULT 'adult_female',
    "language_code" TEXT NOT NULL DEFAULT 'hi-IN',
    "prompt_snapshot" TEXT,
    "status" "AgentProvisioningStatus" NOT NULL DEFAULT 'PENDING',
    "last_error" TEXT,
    "provisioned_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_agents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_agents_event_id_key" ON "event_agents"("event_id");

-- CreateIndex
CREATE INDEX "event_agents_user_id_status_idx" ON "event_agents"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "event_agents_provider_provider_agent_id_key" ON "event_agents"("provider", "provider_agent_id");

-- AddForeignKey
ALTER TABLE "event_agents" ADD CONSTRAINT "event_agents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_agents" ADD CONSTRAINT "event_agents_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
