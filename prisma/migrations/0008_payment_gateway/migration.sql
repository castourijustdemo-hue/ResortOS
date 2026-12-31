ALTER TABLE "payments"
ADD COLUMN "gateway_config_id" UUID,
ADD COLUMN "gateway_payment_id" TEXT,
ADD COLUMN "gateway_order_id" TEXT,
ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "request_hash" TEXT,
ADD COLUMN "checkout_url" TEXT,
ADD COLUMN "payment_option" TEXT,
ADD COLUMN "payment_method" TEXT,
ADD COLUMN "failure_reason" TEXT,
ADD COLUMN "paid_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "payments_resort_id_idempotency_key_key"
ON "payments"("resort_id", "idempotency_key");

CREATE INDEX "payments_resort_id_gateway_config_id_status_idx"
ON "payments"("resort_id", "gateway_config_id", "status");

ALTER TABLE "refunds"
ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "request_hash" TEXT,
ADD COLUMN "failure_reason" TEXT,
ADD COLUMN "processed_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "refunds_resort_id_idempotency_key_key"
ON "refunds"("resort_id", "idempotency_key");

CREATE INDEX "refunds_resort_id_status_created_at_idx"
ON "refunds"("resort_id", "status", "created_at");

CREATE TABLE "payment_gateway_configs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "environment" TEXT NOT NULL DEFAULT 'sandbox',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "credentials_encrypted" TEXT NOT NULL,
  "webhook_secret_encrypted" TEXT,
  "advance_amount" DECIMAL(12,2),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "payment_gateway_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_gateway_configs_resort_id_provider_key"
ON "payment_gateway_configs"("resort_id", "provider");

CREATE INDEX "payment_gateway_configs_resort_id_enabled_deleted_at_idx"
ON "payment_gateway_configs"("resort_id", "enabled", "deleted_at");

CREATE TABLE "payment_webhook_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "gateway_config_id" UUID NOT NULL,
  "payment_id" UUID,
  "provider" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'received',
  "gateway_reference" TEXT,
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_webhook_events_gateway_config_id_event_id_key"
ON "payment_webhook_events"("gateway_config_id", "event_id");

CREATE INDEX "payment_webhook_events_resort_id_status_received_at_idx"
ON "payment_webhook_events"("resort_id", "status", "received_at");

CREATE INDEX "payment_webhook_events_resort_id_payment_id_received_at_idx"
ON "payment_webhook_events"("resort_id", "payment_id", "received_at");

ALTER TABLE "payment_gateway_configs"
ADD CONSTRAINT "payment_gateway_configs_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments"
ADD CONSTRAINT "payments_gateway_config_id_fkey"
FOREIGN KEY ("gateway_config_id") REFERENCES "payment_gateway_configs"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_webhook_events"
ADD CONSTRAINT "payment_webhook_events_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "payment_webhook_events_gateway_config_id_fkey"
FOREIGN KEY ("gateway_config_id") REFERENCES "payment_gateway_configs"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "payment_webhook_events_payment_id_fkey"
FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "permissions" ("id", "code", "name", "status", "created_at", "updated_at")
VALUES
  (gen_random_uuid(), 'payments.manage', 'Manage payment gateway configuration', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'payments.record', 'Record manual payments', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("id", "role_id", "permission_id", "created_at")
SELECT gen_random_uuid(), roles."id", permissions."id", CURRENT_TIMESTAMP
FROM "roles" AS roles
JOIN "permissions" AS permissions
  ON permissions."code" = CASE
    WHEN roles."code" IN ('resort_owner', 'general_manager', 'accountant')
      THEN 'payments.manage'
    ELSE 'payments.record'
  END
WHERE roles."code" IN (
  'resort_owner',
  'general_manager',
  'accountant',
  'reservation_manager',
  'receptionist'
)
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
