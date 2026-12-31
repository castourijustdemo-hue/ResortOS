ALTER TABLE "bookings"
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'direct';

CREATE INDEX "bookings_resort_id_source_created_at_idx"
ON "bookings"("resort_id", "source", "created_at");
