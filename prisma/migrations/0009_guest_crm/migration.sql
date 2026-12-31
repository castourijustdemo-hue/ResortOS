ALTER TABLE "resorts"
ADD COLUMN "country" TEXT;

ALTER TABLE "guests"
ADD COLUMN "country" TEXT,
ADD COLUMN "preferred_language" TEXT,
ADD COLUMN "guest_type" TEXT NOT NULL DEFAULT 'individual',
ADD COLUMN "is_vip" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "source" TEXT,
ADD COLUMN "merged_into_guest_id" UUID,
ADD COLUMN "phone_normalized" TEXT;

UPDATE "guests"
SET "phone_normalized" =
  CASE WHEN left(trim("phone"), 1) = '+' THEN '+' ELSE '' END ||
  regexp_replace("phone", '[^0-9]', '', 'g')
WHERE "phone" IS NOT NULL;

ALTER TABLE "guest_preferences"
ADD COLUMN "preferences" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "ota_reservations"
ADD COLUMN "guest_id" UUID;

CREATE INDEX "guests_resort_id_phone_normalized_idx"
ON "guests"("resort_id", "phone_normalized");

CREATE INDEX "ota_reservations_resort_id_guest_id_idx"
ON "ota_reservations"("resort_id", "guest_id");

CREATE TABLE "guest_identities" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "guest_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "normalized_value" TEXT NOT NULL,
  "display_value" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guest_identities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "guest_identities_resort_id_kind_normalized_value_key"
ON "guest_identities"("resort_id", "kind", "normalized_value");

CREATE INDEX "guest_identities_resort_id_guest_id_idx"
ON "guest_identities"("resort_id", "guest_id");

INSERT INTO "guest_identities" (
  "resort_id", "guest_id", "kind", "normalized_value", "display_value", "source"
)
SELECT "resort_id", "id", 'email', lower(trim("email")), "email", 'migration'
FROM "guests"
WHERE "email" IS NOT NULL AND trim("email") <> ''
ON CONFLICT ("resort_id", "kind", "normalized_value") DO NOTHING;

INSERT INTO "guest_identities" (
  "resort_id", "guest_id", "kind", "normalized_value", "display_value", "source"
)
SELECT
  "resort_id",
  "id",
  'phone',
  CASE WHEN left(trim("phone"), 1) = '+' THEN '+' ELSE '' END ||
    regexp_replace("phone", '[^0-9]', '', 'g'),
  "phone",
  'migration'
FROM "guests"
WHERE "phone" IS NOT NULL AND trim("phone") <> ''
ON CONFLICT ("resort_id", "kind", "normalized_value") DO NOTHING;

CREATE TABLE "guest_consents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "guest_id" UUID NOT NULL,
  "purpose" TEXT NOT NULL,
  "granted" BOOLEAN NOT NULL,
  "source" TEXT NOT NULL,
  "notice_version" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guest_consents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "guest_consents_resort_id_guest_id_purpose_created_at_idx"
ON "guest_consents"("resort_id", "guest_id", "purpose", "created_at");

INSERT INTO "guest_consents" ("resort_id", "guest_id", "purpose", "granted", "source")
SELECT "resort_id", "guest_id", 'marketing', "marketing_consent", 'migration'
FROM "guest_preferences";

CREATE TABLE "guest_occasions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "guest_id" UUID NOT NULL,
  "occasion_type" TEXT NOT NULL,
  "occasion_date" DATE NOT NULL,
  "is_annual" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "guest_occasions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "guest_occasions_resort_id_guest_id_occasion_date_idx"
ON "guest_occasions"("resort_id", "guest_id", "occasion_date");

CREATE TABLE "guest_privacy_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "guest_id" UUID,
  "request_type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMPTZ(6),
  "resolution_notes" TEXT,
  CONSTRAINT "guest_privacy_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "guest_privacy_requests_resort_id_status_requested_at_idx"
ON "guest_privacy_requests"("resort_id", "status", "requested_at");

CREATE INDEX "guest_privacy_requests_resort_id_guest_id_requested_at_idx"
ON "guest_privacy_requests"("resort_id", "guest_id", "requested_at");

CREATE TABLE "guest_crm_settings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "high_value_spend_threshold" DECIMAL(12,2),
  "inactive_days" INTEGER NOT NULL DEFAULT 365,
  "profile_retention_days" INTEGER,
  "enquiry_retention_days" INTEGER,
  "communication_retention_days" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "guest_crm_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "guest_crm_settings_resort_id_key"
ON "guest_crm_settings"("resort_id");

ALTER TABLE "guest_identities"
ADD CONSTRAINT "guest_identities_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "guest_identities_guest_id_fkey"
FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "guest_consents"
ADD CONSTRAINT "guest_consents_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "guest_consents_guest_id_fkey"
FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "guest_occasions"
ADD CONSTRAINT "guest_occasions_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "guest_occasions_guest_id_fkey"
FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "guest_privacy_requests"
ADD CONSTRAINT "guest_privacy_requests_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "guest_privacy_requests_guest_id_fkey"
FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "guest_crm_settings"
ADD CONSTRAINT "guest_crm_settings_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "guests"
ADD CONSTRAINT "guests_merged_into_guest_id_fkey"
FOREIGN KEY ("merged_into_guest_id") REFERENCES "guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ota_reservations"
ADD CONSTRAINT "ota_reservations_guest_id_fkey"
FOREIGN KEY ("guest_id") REFERENCES "guests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
