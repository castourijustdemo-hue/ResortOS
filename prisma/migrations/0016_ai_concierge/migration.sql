CREATE TABLE "ai_concierge_configs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'openai',
  "model" TEXT NOT NULL DEFAULT 'gpt-4.1-mini',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "api_key_encrypted" TEXT,
  "system_prompt" TEXT,
  "supported_languages" TEXT[] NOT NULL DEFAULT ARRAY['en']::TEXT[],
  "consent_text" TEXT,
  "handoff_whatsapp" TEXT,
  "handoff_email" TEXT,
  "handoff_phone" TEXT,
  "retention_days" INTEGER NOT NULL DEFAULT 30,
  "input_cost_per_million" DECIMAL(10, 6),
  "output_cost_per_million" DECIMAL(10, 6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_concierge_configs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_concierge_configs_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ai_concierge_configs_retention_days_check"
    CHECK ("retention_days" BETWEEN 1 AND 365)
);

CREATE UNIQUE INDEX "ai_concierge_configs_resort_id_key"
ON "ai_concierge_configs"("resort_id");

CREATE TABLE "ai_concierge_knowledge" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "locale" TEXT NOT NULL DEFAULT 'en',
  "content" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_concierge_knowledge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_concierge_knowledge_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ai_concierge_knowledge_resort_id_active_locale_idx"
ON "ai_concierge_knowledge"("resort_id", "active", "locale");

CREATE TABLE "ai_concierge_conversations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "consent_at" TIMESTAMPTZ(6) NOT NULL,
  "consent_text_snapshot" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_activity_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_concierge_conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_concierge_conversations_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ai_concierge_conversations_token_hash_key"
ON "ai_concierge_conversations"("token_hash");

CREATE INDEX "ai_concierge_conversations_resort_id_created_at_idx"
ON "ai_concierge_conversations"("resort_id", "created_at");

CREATE INDEX "ai_concierge_conversations_resort_id_status_last_activity_at_idx"
ON "ai_concierge_conversations"("resort_id", "status", "last_activity_at");

CREATE TABLE "ai_concierge_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "conversation_id" UUID NOT NULL,
  "role" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_concierge_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_concierge_messages_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "ai_concierge_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ai_concierge_messages_conversation_id_created_at_idx"
ON "ai_concierge_messages"("conversation_id", "created_at");

CREATE TABLE "ai_concierge_usage" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "model" TEXT NOT NULL,
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "estimated_cost" DECIMAL(12, 8),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_concierge_usage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_concierge_usage_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ai_concierge_usage_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "ai_concierge_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ai_concierge_usage_resort_id_created_at_idx"
ON "ai_concierge_usage"("resort_id", "created_at");

CREATE INDEX "ai_concierge_usage_conversation_id_created_at_idx"
ON "ai_concierge_usage"("conversation_id", "created_at");

CREATE TABLE "ai_concierge_escalations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMPTZ(6),
  CONSTRAINT "ai_concierge_escalations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_concierge_escalations_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ai_concierge_escalations_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "ai_concierge_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ai_concierge_escalations_resort_id_status_created_at_idx"
ON "ai_concierge_escalations"("resort_id", "status", "created_at");

INSERT INTO "permissions" ("code", "name", "status", "updated_at")
VALUES
  ('ai.read', 'Read AI concierge configuration and conversations', 'active', CURRENT_TIMESTAMP),
  ('ai.manage', 'Manage AI concierge configuration and knowledge', 'active', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE
SET "name" = EXCLUDED."name",
    "status" = 'active',
    "updated_at" = CURRENT_TIMESTAMP;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT role_row."id", permission_row."id"
FROM (VALUES
  ('resort_owner', 'ai.read'),
  ('resort_owner', 'ai.manage'),
  ('general_manager', 'ai.read'),
  ('general_manager', 'ai.manage'),
  ('reservation_manager', 'ai.read'),
  ('receptionist', 'ai.read')
) AS assignment("role_code", "permission_code")
JOIN "roles" AS role_row ON role_row."code" = assignment."role_code"
JOIN "permissions" AS permission_row ON permission_row."code" = assignment."permission_code"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
