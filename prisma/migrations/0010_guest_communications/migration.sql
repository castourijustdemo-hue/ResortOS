CREATE TABLE "communication_configs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "resort_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "sender_id" TEXT,
    "sender_name" TEXT,
    "sender_address" TEXT,
    "credentials_encrypted" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "communication_configs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "message_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "resort_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "provider_template_name" TEXT,
    "approval_status" TEXT NOT NULL DEFAULT 'not_required',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "guest_communication_consents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "resort_id" UUID NOT NULL,
    "guest_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_communication_consents_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "notifications"
    ADD COLUMN "template_id" UUID,
    ADD COLUMN "category" TEXT,
    ADD COLUMN "locale" TEXT,
    ADD COLUMN "recipient" TEXT,
    ADD COLUMN "provider_message_id" TEXT,
    ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "max_attempts" INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN "last_error" TEXT,
    ADD COLUMN "next_attempt_at" TIMESTAMPTZ(6),
    ADD COLUMN "delivered_at" TIMESTAMPTZ(6),
    ADD COLUMN "failed_at" TIMESTAMPTZ(6),
    ADD COLUMN "idempotency_key" TEXT,
    ADD COLUMN "marketing" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "communication_configs_resort_id_channel_key"
    ON "communication_configs"("resort_id", "channel");
CREATE UNIQUE INDEX "message_templates_resort_id_channel_code_locale_key"
    ON "message_templates"("resort_id", "channel", "code", "locale");
CREATE INDEX "message_templates_resort_id_category_active_idx"
    ON "message_templates"("resort_id", "category", "active");
CREATE INDEX "guest_communication_consents_resort_id_guest_id_channel_purpose_created_at_idx"
    ON "guest_communication_consents"("resort_id", "guest_id", "channel", "purpose", "created_at");
CREATE UNIQUE INDEX "notifications_resort_id_idempotency_key_key"
    ON "notifications"("resort_id", "idempotency_key");
CREATE INDEX "notifications_resort_id_status_next_attempt_at_idx"
    ON "notifications"("resort_id", "status", "next_attempt_at");
CREATE INDEX "notifications_resort_id_guest_id_created_at_idx"
    ON "notifications"("resort_id", "guest_id", "created_at");

ALTER TABLE "communication_configs"
    ADD CONSTRAINT "communication_configs_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "message_templates"
    ADD CONSTRAINT "message_templates_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "guest_communication_consents"
    ADD CONSTRAINT "guest_communication_consents_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "guest_communication_consents"
    ADD CONSTRAINT "guest_communication_consents_guest_id_fkey"
    FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications"
    ADD CONSTRAINT "notifications_template_id_fkey"
    FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
