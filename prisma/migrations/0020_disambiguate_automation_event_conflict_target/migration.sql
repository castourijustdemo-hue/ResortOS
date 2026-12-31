CREATE OR REPLACE FUNCTION "enqueue_automation_event"(
  "event_resort_id" UUID,
  "event_key" TEXT,
  "event_type" TEXT,
  "event_payload" JSONB
) RETURNS VOID AS $$
#variable_conflict use_column
BEGIN
  INSERT INTO "automation_events" ("resort_id", "event_key", "trigger_type", "payload")
  VALUES ($1, $2, $3, $4)
  ON CONFLICT ("resort_id", "event_key") DO NOTHING;
END;
$$ LANGUAGE plpgsql;
