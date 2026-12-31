CREATE TABLE "subscription_plans" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "module_pricing" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "usage_limits" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "monthly_amount" DECIMAL(12, 2),
  "annual_amount" DECIMAL(12, 2),
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "trial_days" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subscription_plans_trial_days_check" CHECK ("trial_days" BETWEEN 0 AND 365),
  CONSTRAINT "subscription_plans_monthly_amount_check" CHECK ("monthly_amount" IS NULL OR "monthly_amount" >= 0),
  CONSTRAINT "subscription_plans_annual_amount_check" CHECK ("annual_amount" IS NULL OR "annual_amount" >= 0)
);

CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans"("code");
CREATE INDEX "subscription_plans_status_name_idx" ON "subscription_plans"("status", "name");

INSERT INTO "subscription_plans" (
  "code", "name", "description", "modules", "currency", "trial_days", "monthly_amount", "annual_amount"
)
VALUES
  (
    'starter',
    'Starter',
    'Website, CMS and enquiry management.',
    ARRAY['website', 'cms', 'enquiries']::TEXT[],
    'USD',
    0,
    NULL,
    NULL
  ),
  (
    'professional',
    'Professional',
    'Booking engine, CRM, payments, guest automation and reports.',
    ARRAY['website', 'cms', 'enquiries', 'booking_engine', 'crm', 'payments', 'guest_automation', 'reports']::TEXT[],
    'USD',
    0,
    NULL,
    NULL
  ),
  (
    'enterprise',
    'Enterprise',
    'Professional features plus OTA management, advanced operations, AI and analytics.',
    ARRAY['website', 'cms', 'enquiries', 'booking_engine', 'crm', 'payments', 'guest_automation', 'reports', 'ota_channel_management', 'advanced_operations', 'ai_concierge', 'multi_property', 'advanced_analytics']::TEXT[],
    'USD',
    0,
    NULL,
    NULL
  ),
  (
    'development',
    'Development',
    'Local development plan; not a commercial offering.',
    ARRAY['website', 'cms', 'enquiries', 'booking_engine', 'crm', 'payments', 'guest_automation', 'reports', 'ota_channel_management', 'advanced_operations', 'ai_concierge', 'multi_property', 'advanced_analytics']::TEXT[],
    'USD',
    0,
    0,
    0
  )
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "subscription_plans" ("code", "name", "description", "status")
SELECT DISTINCT subscription."plan_code", initcap(replace(subscription."plan_code", '_', ' ')),
       'Migrated subscription plan; configure modules and pricing before use.', 'inactive'
FROM "subscriptions" AS subscription
WHERE NOT EXISTS (
  SELECT 1 FROM "subscription_plans" AS plan WHERE plan."code" = subscription."plan_code"
)
ON CONFLICT ("code") DO NOTHING;

ALTER TABLE "subscriptions"
  ADD COLUMN "billing_interval" TEXT NOT NULL DEFAULT 'monthly',
  ADD COLUMN "trial_ends_at" TIMESTAMPTZ(6),
  ADD COLUMN "current_period_start" TIMESTAMPTZ(6),
  ADD COLUMN "current_period_end" TIMESTAMPTZ(6),
  ADD COLUMN "canceled_at" TIMESTAMPTZ(6),
  ADD COLUMN "module_overrides" JSONB NOT NULL DEFAULT '{}'::JSONB;

UPDATE "subscriptions"
SET "current_period_start" = "starts_at",
    "current_period_end" = "ends_at";

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_plan_code_fkey"
    FOREIGN KEY ("plan_code") REFERENCES "subscription_plans"("code")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "subscriptions_billing_interval_check"
    CHECK ("billing_interval" IN ('monthly', 'annual'));

DROP INDEX IF EXISTS "subscriptions_resort_id_plan_code_key";

CREATE TABLE "subscription_invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "subscription_id" UUID NOT NULL,
  "invoice_number" TEXT NOT NULL,
  "amount" DECIMAL(12, 2) NOT NULL,
  "currency" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "billing_period_start" TIMESTAMPTZ(6),
  "billing_period_end" TIMESTAMPTZ(6),
  "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "due_at" TIMESTAMPTZ(6),
  "paid_at" TIMESTAMPTZ(6),
  "payment_reference" TEXT,
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subscription_invoices_amount_check" CHECK ("amount" >= 0),
  CONSTRAINT "subscription_invoices_status_check" CHECK ("status" IN ('open', 'paid', 'void', 'overdue')),
  CONSTRAINT "subscription_invoices_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "subscription_invoices_subscription_id_fkey"
    FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "subscription_invoices_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "subscription_invoices_invoice_number_key" ON "subscription_invoices"("invoice_number");
CREATE INDEX "subscription_invoices_resort_id_status_issued_at_idx"
  ON "subscription_invoices"("resort_id", "status", "issued_at");
CREATE INDEX "subscription_invoices_subscription_id_issued_at_idx"
  ON "subscription_invoices"("subscription_id", "issued_at");

INSERT INTO "permissions" ("code", "name", "status", "updated_at")
VALUES
  ('platform.subscriptions.manage', 'Manage platform subscriptions and plans', 'active', CURRENT_TIMESTAMP),
  ('platform.billing.read', 'Read platform billing history', 'active', CURRENT_TIMESTAMP),
  ('platform.billing.manage', 'Issue invoices and manage billing records', 'active', CURRENT_TIMESTAMP),
  ('platform.analytics.read', 'Read platform-wide analytics and usage', 'active', CURRENT_TIMESTAMP),
  ('platform.audit.read', 'Read platform-wide audit logs', 'active', CURRENT_TIMESTAMP),
  ('platform.settings.manage', 'Manage platform configuration', 'active', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE
SET "name" = EXCLUDED."name",
    "status" = 'active',
    "updated_at" = CURRENT_TIMESTAMP;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT role_row."id", permission_row."id"
FROM "roles" AS role_row
CROSS JOIN "permissions" AS permission_row
WHERE role_row."code" = 'super_admin'
  AND permission_row."code" LIKE 'platform.%'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
