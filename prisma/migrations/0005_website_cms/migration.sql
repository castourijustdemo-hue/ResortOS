CREATE TABLE "website_settings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "locale" TEXT NOT NULL DEFAULT 'en',
  "supported_locales" TEXT[] NOT NULL DEFAULT ARRAY['en']::TEXT[],
  "template" TEXT NOT NULL DEFAULT 'coastal-editorial',
  "branding" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "navigation" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "social_links" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "seo_defaults" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "website_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "website_settings_resort_id_key"
ON "website_settings"("resort_id");

ALTER TABLE "website_settings"
  ADD CONSTRAINT "website_settings_resort_id_fkey"
  FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "website_pages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "locale" TEXT NOT NULL DEFAULT 'en',
  "type" TEXT NOT NULL DEFAULT 'page',
  "slug" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "excerpt" TEXT,
  "content" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "hero_image" TEXT,
  "seo_title" TEXT,
  "seo_description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "website_pages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "website_pages_status_check" CHECK ("status" IN ('draft', 'published', 'archived'))
);

CREATE UNIQUE INDEX "website_pages_resort_id_locale_slug_key"
ON "website_pages"("resort_id", "locale", "slug");
CREATE INDEX "website_pages_resort_id_status_type_idx"
ON "website_pages"("resort_id", "status", "type");
CREATE INDEX "website_pages_resort_id_locale_published_at_idx"
ON "website_pages"("resort_id", "locale", "published_at");

ALTER TABLE "website_pages"
  ADD CONSTRAINT "website_pages_resort_id_fkey"
  FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "website_assets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "media_type" TEXT NOT NULL,
  "alt_text" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "website_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "website_assets_media_type_check" CHECK ("media_type" IN ('image', 'video'))
);

CREATE INDEX "website_assets_resort_id_media_type_created_at_idx"
ON "website_assets"("resort_id", "media_type", "created_at");

ALTER TABLE "website_assets"
  ADD CONSTRAINT "website_assets_resort_id_fkey"
  FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "website_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "website_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "castouri_tenant_isolation"
ON "website_settings"
FOR ALL TO castouri_app
USING ("resort_id" = app.current_resort_id())
WITH CHECK ("resort_id" = app.current_resort_id());

ALTER TABLE "website_pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "website_pages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "castouri_tenant_isolation"
ON "website_pages"
FOR ALL TO castouri_app
USING ("resort_id" = app.current_resort_id())
WITH CHECK ("resort_id" = app.current_resort_id());

ALTER TABLE "website_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "website_assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY "castouri_tenant_isolation"
ON "website_assets"
FOR ALL TO castouri_app
USING ("resort_id" = app.current_resort_id())
WITH CHECK ("resort_id" = app.current_resort_id());

GRANT SELECT ON TABLE "website_settings", "website_pages", "website_assets" TO castouri_app;
