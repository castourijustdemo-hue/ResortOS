ALTER TABLE "room_types"
ADD COLUMN "image_url" TEXT;

ALTER TABLE "rate_plans"
ADD COLUMN "weekday_amount" DECIMAL(12,2),
ADD COLUMN "weekend_amount" DECIMAL(12,2),
ADD COLUMN "extra_adult_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "child_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "extra_bed_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "meal_plan" TEXT NOT NULL DEFAULT 'room_only',
ADD COLUMN "child_pricing" JSONB NOT NULL DEFAULT '[]'::jsonb,
ADD COLUMN "cancellation_policy" TEXT,
ADD COLUMN "package_details" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "room_inventory"
ADD COLUMN "blocked_count" INTEGER NOT NULL DEFAULT 0;

UPDATE "room_inventory"
SET "blocked_count" = GREATEST(0, "total_count" - "available_count" - "sold_count");

ALTER TABLE "room_inventory"
ADD CONSTRAINT "room_inventory_counts_check"
CHECK (
  "total_count" >= 0
  AND "available_count" >= 0
  AND "sold_count" >= 0
  AND "blocked_count" >= 0
  AND "available_count" + "sold_count" + "blocked_count" <= "total_count"
);

ALTER TABLE "bookings"
ADD COLUMN "hold_id" UUID,
ADD COLUMN "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "adults" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "children" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "child_ages" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN "coupon_code" TEXT,
ADD COLUMN "price_snapshot" JSONB NOT NULL DEFAULT '{}'::jsonb,
ADD COLUMN "cancellation_policy" TEXT,
ADD COLUMN "accepted_policy_at" TIMESTAMPTZ(6),
ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "completion_hash" TEXT;

CREATE UNIQUE INDEX "bookings_resort_id_idempotency_key_key"
ON "bookings"("resort_id", "idempotency_key");

ALTER TABLE "booking_items"
ADD COLUMN "rate_plan_id" UUID,
ADD COLUMN "adults" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "children" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "child_ages" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN "tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "price_snapshot" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX "booking_items_resort_id_rate_plan_id_idx"
ON "booking_items"("resort_id", "rate_plan_id");

ALTER TABLE "booking_items"
ADD CONSTRAINT "booking_items_rate_plan_id_fkey"
FOREIGN KEY ("rate_plan_id") REFERENCES "rate_plans"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "booking_settings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "tax_inclusive" BOOLEAN NOT NULL DEFAULT false,
  "hold_minutes" INTEGER NOT NULL DEFAULT 15,
  "children_require_ages" BOOLEAN NOT NULL DEFAULT true,
  "weekend_days" INTEGER[] NOT NULL DEFAULT ARRAY[5, 6]::INTEGER[],
  "cancellation_policy" TEXT NOT NULL DEFAULT 'Contact the resort for cancellation terms.',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "booking_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_settings_resort_id_key" UNIQUE ("resort_id"),
  CONSTRAINT "booking_settings_tax_rate_check" CHECK ("tax_rate" >= 0 AND "tax_rate" <= 100),
  CONSTRAINT "booking_settings_hold_minutes_check" CHECK ("hold_minutes" BETWEEN 1 AND 60)
);

ALTER TABLE "booking_settings"
ADD CONSTRAINT "booking_settings_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "inventory_holds" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "coupon_id" UUID,
  "coupon_code" TEXT,
  "coupon_reserved" BOOLEAN NOT NULL DEFAULT false,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "request" JSONB NOT NULL,
  "price_snapshot" JSONB NOT NULL,
  "currency" TEXT NOT NULL,
  "subtotal" DECIMAL(12,2) NOT NULL,
  "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "tax" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "total" DECIMAL(12,2) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_holds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_holds_resort_id_idempotency_key_key" UNIQUE ("resort_id", "idempotency_key")
);

CREATE INDEX "inventory_holds_resort_id_status_expires_at_idx"
ON "inventory_holds"("resort_id", "status", "expires_at");

ALTER TABLE "inventory_holds"
ADD CONSTRAINT "inventory_holds_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inventory_holds"
ADD CONSTRAINT "inventory_holds_coupon_id_fkey"
FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_hold_id_fkey"
FOREIGN KEY ("hold_id") REFERENCES "inventory_holds"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "inventory_hold_days" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "hold_id" UUID NOT NULL,
  "room_type_id" UUID NOT NULL,
  "date" DATE NOT NULL,
  "quantity" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inventory_hold_days_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_hold_days_hold_id_room_type_id_date_key" UNIQUE ("hold_id", "room_type_id", "date"),
  CONSTRAINT "inventory_hold_days_quantity_check" CHECK ("quantity" > 0)
);

CREATE INDEX "inventory_hold_days_resort_id_room_type_id_date_idx"
ON "inventory_hold_days"("resort_id", "room_type_id", "date");

ALTER TABLE "inventory_hold_days"
ADD CONSTRAINT "inventory_hold_days_resort_id_fkey"
FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "inventory_hold_days_hold_id_fkey"
FOREIGN KEY ("hold_id") REFERENCES "inventory_holds"("id")
ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "inventory_hold_days_room_type_id_fkey"
FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
