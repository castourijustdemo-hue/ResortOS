ALTER TABLE "bookings"
  ADD COLUMN "portal_access_token_hash" TEXT,
  ADD COLUMN "portal_access_token_expires_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "bookings_portal_access_token_hash_key"
  ON "bookings"("portal_access_token_hash");

ALTER TABLE "service_requests"
  ALTER COLUMN "service_id" DROP NOT NULL,
  ADD COLUMN "request_type" TEXT NOT NULL DEFAULT 'service',
  ADD COLUMN "idempotency_key" TEXT,
  ADD COLUMN "details" JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';

CREATE UNIQUE INDEX "service_requests_booking_id_idempotency_key_key"
  ON "service_requests"("booking_id", "idempotency_key");
CREATE INDEX "service_requests_resort_id_request_type_status_requested_at_idx"
  ON "service_requests"("resort_id", "request_type", "status", "requested_at");
