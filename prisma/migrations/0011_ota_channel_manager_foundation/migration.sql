ALTER TABLE "ota_connections"
  ALTER COLUMN "credentials_encrypted" DROP NOT NULL;

ALTER TABLE "ota_sync_logs"
  ADD COLUMN "idempotency_key" TEXT;

CREATE UNIQUE INDEX "ota_sync_logs_resort_id_connection_id_idempotency_key_key"
ON "ota_sync_logs"("resort_id", "connection_id", "idempotency_key");

INSERT INTO "ota_channels" ("code", "name", "status", "updated_at")
VALUES
  ('booking_com', 'Booking.com', 'active', CURRENT_TIMESTAMP),
  ('makemytrip', 'MakeMyTrip', 'active', CURRENT_TIMESTAMP),
  ('goibibo', 'Goibibo', 'active', CURRENT_TIMESTAMP),
  ('agoda', 'Agoda', 'active', CURRENT_TIMESTAMP),
  ('expedia', 'Expedia', 'active', CURRENT_TIMESTAMP),
  ('airbnb', 'Airbnb', 'active', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "permissions" ("code", "name", "status", "updated_at")
VALUES
  ('ota.read', 'Read OTA channel connections and synchronization status', 'active', CURRENT_TIMESTAMP),
  ('ota.manage', 'Manage OTA connection requests and property mappings', 'active', CURRENT_TIMESTAMP),
  ('ota.sync', 'Request OTA synchronization', 'active', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE
SET "name" = EXCLUDED."name",
    "status" = 'active',
    "updated_at" = CURRENT_TIMESTAMP;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT role_row."id", permission_row."id"
FROM (VALUES
  ('resort_owner', 'ota.read'),
  ('resort_owner', 'ota.manage'),
  ('resort_owner', 'ota.sync'),
  ('general_manager', 'ota.read'),
  ('general_manager', 'ota.manage'),
  ('general_manager', 'ota.sync'),
  ('reservation_manager', 'ota.read'),
  ('reservation_manager', 'ota.sync')
) AS assignment("role_code", "permission_code")
JOIN "roles" AS role_row ON role_row."code" = assignment."role_code"
JOIN "permissions" AS permission_row ON permission_row."code" = assignment."permission_code"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
