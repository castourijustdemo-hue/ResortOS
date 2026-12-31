ALTER TABLE "subscription_plans"
  ADD COLUMN "package_type" TEXT NOT NULL DEFAULT 'resort_professional',
  ADD COLUMN "deployment_model" TEXT NOT NULL DEFAULT 'shared',
  ADD COLUMN "integrations" JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN "service_levels" JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN "license_terms" JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN "implementation_fee" DECIMAL(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE "subscription_plans"
  ADD CONSTRAINT "subscription_plans_package_type_check"
    CHECK ("package_type" IN (
      'website_starter',
      'resort_professional',
      'resort_enterprise',
      'dedicated_deployment',
      'white_label_ownership'
    )),
  ADD CONSTRAINT "subscription_plans_deployment_model_check"
    CHECK ("deployment_model" IN ('shared', 'dedicated', 'hybrid')),
  ADD CONSTRAINT "subscription_plans_implementation_fee_check"
    CHECK ("implementation_fee" >= 0);

UPDATE "subscription_plans"
SET "package_type" = CASE "code"
      WHEN 'starter' THEN 'website_starter'
      WHEN 'professional' THEN 'resort_professional'
      WHEN 'enterprise' THEN 'resort_enterprise'
      ELSE "package_type"
    END,
    "deployment_model" = CASE
      WHEN "code" = 'dedicated' THEN 'dedicated'
      ELSE "deployment_model"
    END;

INSERT INTO "subscription_plans" (
  "code", "name", "description", "package_type", "deployment_model", "modules", "license_terms"
)
VALUES
  (
    'dedicated',
    'Dedicated Deployment',
    'Independently deployed application and database; infrastructure handoff required.',
    'dedicated_deployment',
    'dedicated',
    ARRAY['website_cms', 'booking_engine', 'crm', 'payment_gateway', 'whatsapp', 'email_sms',
          'ota_channel_manager', 'guest_portal', 'housekeeping', 'maintenance', 'ai_concierge',
          'marketing_automation', 'advanced_analytics']::TEXT[],
    '{"dedicatedDeploymentLicense": true, "sourceCodeLicense": false, "intellectualPropertyTransfer": false}'::JSONB
  ),
  (
    'white-label',
    'White-Label Ownership',
    'White-label usage rights; source-code and intellectual-property rights are not included.',
    'white_label_ownership',
    'shared',
    ARRAY['website_cms', 'booking_engine', 'crm', 'payment_gateway', 'whatsapp', 'email_sms',
          'ota_channel_manager', 'guest_portal', 'housekeeping', 'maintenance', 'ai_concierge',
          'marketing_automation', 'advanced_analytics']::TEXT[],
    '{"whiteLabelUsageRights": true, "sourceCodeLicense": false, "intellectualPropertyTransfer": false}'::JSONB
  )
ON CONFLICT ("code") DO NOTHING;

ALTER TABLE "subscriptions"
  ADD COLUMN "setup_fee" DECIMAL(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_setup_fee_check" CHECK ("setup_fee" >= 0);

ALTER TABLE "subscription_invoices"
  ADD COLUMN "charge_type" TEXT NOT NULL DEFAULT 'subscription',
  ADD COLUMN "description" TEXT;
ALTER TABLE "subscription_invoices"
  ADD CONSTRAINT "subscription_invoices_charge_type_check"
  CHECK ("charge_type" IN ('subscription', 'setup', 'addon', 'custom_development'));

CREATE TABLE "resort_provisioning" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "business_information" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "contact_information" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "room_categories" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "room_inventory" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "pricing" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "facilities" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "images" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "integration_settings" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resort_provisioning_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resort_provisioning_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "resort_provisioning_resort_id_key" ON "resort_provisioning"("resort_id");

CREATE TABLE "resort_deployments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "model" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'requested',
  "region" TEXT,
  "data_region" TEXT,
  "app_endpoint" TEXT,
  "database_ref" TEXT,
  "configuration" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "provisioned_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resort_deployments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resort_deployments_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "resort_deployments_model_check" CHECK ("model" IN ('shared', 'dedicated', 'hybrid')),
  CONSTRAINT "resort_deployments_status_check"
    CHECK ("status" IN ('requested', 'provisioning', 'ready', 'failed', 'decommissioned'))
);
CREATE UNIQUE INDEX "resort_deployments_resort_id_key" ON "resort_deployments"("resort_id");
CREATE INDEX "resort_deployments_model_status_idx" ON "resort_deployments"("model", "status");

CREATE TABLE "resort_customer_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "requested_by_id" UUID,
  "request_type" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "details" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "status" TEXT NOT NULL DEFAULT 'open',
  "admin_response" TEXT,
  "resolved_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resort_customer_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resort_customer_requests_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "resort_customer_requests_type_check"
    CHECK ("request_type" IN ('support', 'module', 'customization', 'addon', 'renewal')),
  CONSTRAINT "resort_customer_requests_status_check"
    CHECK ("status" IN ('open', 'in_progress', 'waiting_customer', 'completed', 'declined'))
);
CREATE INDEX "resort_customer_requests_resort_id_status_created_at_idx"
  ON "resort_customer_requests"("resort_id", "status", "created_at");

DO $$
DECLARE
  tenant_table TEXT;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'resort_provisioning',
    'resort_deployments',
    'resort_customer_requests'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY castouri_tenant_isolation ON %I
       FOR ALL TO castouri_app
       USING (resort_id = app.current_resort_id())
       WITH CHECK (resort_id = app.current_resort_id())',
      tenant_table
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO castouri_app', tenant_table);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON TABLE "resort_domains" TO castouri_app;
