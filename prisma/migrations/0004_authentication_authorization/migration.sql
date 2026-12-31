ALTER TABLE "users"
  ADD COLUMN "display_name" TEXT,
  ADD COLUMN "email_verified_at" TIMESTAMPTZ(6),
  ADD COLUMN "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mfa_secret_encrypted" TEXT,
  ADD COLUMN "password_changed_at" TIMESTAMPTZ(6);

ALTER TABLE "user_sessions"
  ALTER COLUMN "resort_id" DROP NOT NULL,
  ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'resort',
  ADD COLUMN "mfa_verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "ip_address" TEXT,
  ADD COLUMN "user_agent" TEXT,
  ADD COLUMN "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "user_sessions"
  ADD CONSTRAINT "user_sessions_scope_check"
  CHECK ("scope" IN ('platform', 'resort', 'guest')),
  ADD CONSTRAINT "user_sessions_scope_resort_check"
  CHECK (
    ("scope" = 'platform' AND "resort_id" IS NULL) OR
    ("scope" IN ('resort', 'guest') AND "resort_id" IS NOT NULL)
  );

CREATE INDEX "user_sessions_scope_status_idx"
ON "user_sessions"("scope", "status");

CREATE TABLE "platform_user_roles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "role_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "platform_user_roles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "platform_user_roles_user_id_role_id_key"
ON "platform_user_roles"("user_id", "role_id");
CREATE INDEX "platform_user_roles_user_id_status_idx"
ON "platform_user_roles"("user_id", "status");

CREATE TABLE "resort_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "role_id" UUID NOT NULL,
  "invited_by_id" UUID NOT NULL,
  "accepted_by_id" UUID,
  "token_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "resort_invitations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "resort_invitations_token_hash_key"
ON "resort_invitations"("token_hash");
CREATE UNIQUE INDEX "resort_invitations_resort_id_email_role_id_status_key"
ON "resort_invitations"("resort_id", "email", "role_id", "status");
CREATE INDEX "resort_invitations_resort_id_status_expires_at_idx"
ON "resort_invitations"("resort_id", "status", "expires_at");

CREATE TABLE "password_reset_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key"
ON "password_reset_tokens"("token_hash");
CREATE INDEX "password_reset_tokens_user_id_status_expires_at_idx"
ON "password_reset_tokens"("user_id", "status", "expires_at");
CREATE UNIQUE INDEX "password_reset_tokens_one_pending_per_user_key"
ON "password_reset_tokens"("user_id")
WHERE "status" = 'pending';

CREATE TABLE "email_verification_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "email_verification_tokens_token_hash_key"
ON "email_verification_tokens"("token_hash");
CREATE INDEX "email_verification_tokens_user_id_status_expires_at_idx"
ON "email_verification_tokens"("user_id", "status", "expires_at");
CREATE UNIQUE INDEX "email_verification_tokens_one_pending_per_user_key"
ON "email_verification_tokens"("user_id")
WHERE "status" = 'pending';

CREATE TABLE "login_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID,
  "resort_id" UUID,
  "email" TEXT NOT NULL,
  "success" BOOLEAN NOT NULL,
  "reason" TEXT,
  "ip_address" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "login_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "login_history_user_id_created_at_idx"
ON "login_history"("user_id", "created_at");
CREATE INDEX "login_history_resort_id_created_at_idx"
ON "login_history"("resort_id", "created_at");

ALTER TABLE "platform_user_roles"
  ADD CONSTRAINT "platform_user_roles_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "platform_user_roles_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "roles"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "resort_invitations"
  ADD CONSTRAINT "resort_invitations_resort_id_fkey"
  FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "resort_invitations_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "roles"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "resort_invitations_invited_by_id_fkey"
  FOREIGN KEY ("invited_by_id") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "resort_invitations_accepted_by_id_fkey"
  FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "password_reset_tokens"
  ADD CONSTRAINT "password_reset_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "email_verification_tokens"
  ADD CONSTRAINT "email_verification_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "login_history"
  ADD CONSTRAINT "login_history_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "login_history_resort_id_fkey"
  FOREIGN KEY ("resort_id") REFERENCES "resorts"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "resort_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "resort_invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "castouri_tenant_isolation"
ON "resort_invitations"
FOR ALL TO castouri_app
USING ("resort_id" = app.current_resort_id())
WITH CHECK ("resort_id" = app.current_resort_id());

ALTER TABLE "login_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "login_history" FORCE ROW LEVEL SECURITY;
CREATE POLICY "castouri_tenant_isolation"
ON "login_history"
FOR ALL TO castouri_app
USING ("resort_id" = app.current_resort_id())
WITH CHECK ("resort_id" = app.current_resort_id());

GRANT SELECT ON TABLE "resort_invitations", "login_history" TO castouri_app;
