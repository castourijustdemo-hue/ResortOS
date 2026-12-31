CREATE TABLE "inventory_sync_outbox" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "event_key" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_error" TEXT,
  "processed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "inventory_sync_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_sync_outbox_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_sync_outbox_connection_id_fkey"
    FOREIGN KEY ("connection_id") REFERENCES "ota_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "inventory_sync_outbox_resort_id_connection_id_event_key_key"
  ON "inventory_sync_outbox"("resort_id", "connection_id", "event_key");
CREATE INDEX "inventory_sync_outbox_status_next_attempt_at_created_at_idx"
  ON "inventory_sync_outbox"("status", "next_attempt_at", "created_at");
CREATE INDEX "inventory_sync_outbox_resort_id_connection_id_status_created_at_idx"
  ON "inventory_sync_outbox"("resort_id", "connection_id", "status", "created_at");

CREATE FUNCTION "enqueue_inventory_sync_outbox"() RETURNS TRIGGER AS $$
DECLARE
  row_data JSONB;
  affected_resort UUID;
  source_name TEXT;
  parent_source TEXT;
  connection_row RECORD;
  event_payload JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    row_data := to_jsonb(OLD);
  ELSE
    row_data := to_jsonb(NEW);
  END IF;

  affected_resort := NULLIF(row_data ->> 'resort_id', '')::UUID;
  IF affected_resort IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  source_name := NULLIF(current_setting('castouri.ota_source', true), '');
  IF source_name IS NULL THEN
    source_name := NULLIF(row_data ->> 'source', '');
  END IF;
  IF source_name IS NULL AND TG_TABLE_NAME = 'booking_items' THEN
    SELECT "source" INTO parent_source
    FROM "bookings"
    WHERE "id" = (row_data ->> 'booking_id')::UUID
      AND "resort_id" = affected_resort;
    source_name := parent_source;
  END IF;
  source_name := COALESCE(source_name, 'application');

  event_payload := jsonb_build_object(
    'table', TG_TABLE_NAME,
    'operation', TG_OP,
    'data', row_data,
    'oldData', CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END,
    'occurredAt', clock_timestamp(),
    'transactionId', txid_current()
  );

  FOR connection_row IN
    SELECT connections."id", channels."code"
    FROM "ota_connections" AS connections
    JOIN "ota_channels" AS channels ON channels."id" = connections."channel_id"
    WHERE connections."resort_id" = affected_resort
      AND connections."status" = 'active'
      AND connections."deleted_at" IS NULL
      AND source_name NOT IN (channels."code", 'ota:' || channels."code")
  LOOP
    INSERT INTO "inventory_sync_outbox" (
      "resort_id",
      "connection_id",
      "event_key",
      "event_type",
      "source",
      "payload"
    ) VALUES (
      affected_resort,
      connection_row."id",
      gen_random_uuid()::TEXT,
      TG_ARGV[0],
      source_name,
      event_payload
    );
  END LOOP;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "room_inventory_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "room_inventory"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('inventory.changed');

CREATE TRIGGER "bookings_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "bookings"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('booking.changed');

CREATE TRIGGER "booking_items_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "booking_items"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('booking_item.changed');

CREATE TRIGGER "rate_plans_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "rate_plans"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('rate.changed');

CREATE TRIGGER "seasonal_rates_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "seasonal_rates"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('rate.changed');

CREATE TRIGGER "rooms_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "rooms"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('inventory.capacity_changed');

CREATE TRIGGER "room_types_sync_outbox"
AFTER INSERT OR UPDATE OR DELETE ON "room_types"
FOR EACH ROW EXECUTE FUNCTION "enqueue_inventory_sync_outbox"('inventory.capacity_changed');
