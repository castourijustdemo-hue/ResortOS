ALTER TABLE "rooms"
ADD COLUMN "housekeeping_status" TEXT NOT NULL DEFAULT 'inspected';

UPDATE "rooms"
SET
  "housekeeping_status" = CASE "status"
    WHEN 'dirty' THEN 'dirty'
    WHEN 'cleaning' THEN 'cleaning'
    WHEN 'clean' THEN 'clean'
    ELSE 'inspected'
  END,
  "status" = 'available'
WHERE "status" IN ('occupied', 'dirty', 'cleaning', 'clean', 'inspected');

ALTER TABLE "housekeeping_tasks"
ADD COLUMN "task_type" TEXT NOT NULL DEFAULT 'routine',
ADD COLUMN "completion_notes" TEXT;

ALTER TABLE "maintenance_tasks"
ADD COLUMN "completion_notes" TEXT,
ADD COLUMN "issue_key" TEXT,
ADD COLUMN "photos" JSONB NOT NULL DEFAULT '[]'::jsonb,
ADD COLUMN "blocks_room" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX "maintenance_tasks_resort_id_issue_key_idx"
ON "maintenance_tasks"("resort_id", "issue_key");

CREATE TABLE "maintenance_expenses" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "maintenance_task_id" UUID NOT NULL,
  "recorded_by_user_id" UUID NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "maintenance_expenses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "maintenance_expenses_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "maintenance_expenses_maintenance_task_id_fkey"
    FOREIGN KEY ("maintenance_task_id") REFERENCES "maintenance_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "maintenance_expenses_recorded_by_user_id_fkey"
    FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "maintenance_expenses_resort_id_maintenance_task_id_created_at_idx"
ON "maintenance_expenses"("resort_id", "maintenance_task_id", "created_at");
