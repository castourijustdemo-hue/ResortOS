ALTER TABLE "guests"
ADD COLUMN "automation_segment" TEXT;

CREATE INDEX "guests_resort_id_automation_segment_idx"
ON "guests"("resort_id", "automation_segment");

ALTER TABLE "automation_workflows"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "automation_logs"
ADD COLUMN "workflow_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "execution_key" TEXT,
ADD COLUMN "definition" JSONB NOT NULL DEFAULT '{}'::jsonb,
ADD COLUMN "current_node_id" TEXT,
ADD COLUMN "context" JSONB,
ADD COLUMN "attempt_count" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "automation_logs_resort_id_execution_key_key"
ON "automation_logs"("resort_id", "execution_key");

CREATE INDEX "automation_logs_resort_id_status_created_at_idx"
ON "automation_logs"("resort_id", "status", "created_at");

CREATE TABLE "automation_action_executions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "workflow_log_id" UUID NOT NULL,
  "node_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'started',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "result" JSONB,
  "error_message" TEXT,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "automation_action_executions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "automation_action_executions_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "automation_action_executions_workflow_log_id_fkey"
    FOREIGN KEY ("workflow_log_id") REFERENCES "automation_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "automation_action_executions_workflow_log_id_node_id_key"
ON "automation_action_executions"("workflow_log_id", "node_id");

CREATE INDEX "automation_action_executions_resort_id_status_started_at_idx"
ON "automation_action_executions"("resort_id", "status", "started_at");

CREATE TABLE "automation_workflow_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "definition" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by_user_id" UUID,
  CONSTRAINT "automation_workflow_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "automation_workflow_versions_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "automation_workflow_versions_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "automation_workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "automation_workflow_versions_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "automation_workflow_versions_workflow_id_version_key"
ON "automation_workflow_versions"("workflow_id", "version");

CREATE INDEX "automation_workflow_versions_resort_id_workflow_id_created_at_idx"
ON "automation_workflow_versions"("resort_id", "workflow_id", "created_at");

INSERT INTO "automation_workflow_versions" ("resort_id", "workflow_id", "version", "definition")
SELECT "resort_id", "id", 1, "definition"
FROM "automation_workflows";

CREATE TABLE "automation_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "event_key" TEXT NOT NULL,
  "trigger_type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "error_message" TEXT,
  "processed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "automation_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "automation_events_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "automation_events_resort_id_event_key_key"
ON "automation_events"("resort_id", "event_key");

CREATE INDEX "automation_events_status_next_attempt_at_created_at_idx"
ON "automation_events"("status", "next_attempt_at", "created_at");

CREATE INDEX "automation_events_resort_id_trigger_type_created_at_idx"
ON "automation_events"("resort_id", "trigger_type", "created_at");

CREATE TABLE "automation_staff_tasks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resort_id" UUID NOT NULL,
  "workflow_id" UUID,
  "execution_key" TEXT NOT NULL,
  "task_type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open',
  "assigned_to_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "automation_staff_tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "automation_staff_tasks_resort_id_fkey"
    FOREIGN KEY ("resort_id") REFERENCES "resorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "automation_staff_tasks_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "automation_workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "automation_staff_tasks_assigned_to_user_id_fkey"
    FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "automation_staff_tasks_resort_id_execution_key_key"
ON "automation_staff_tasks"("resort_id", "execution_key");

CREATE INDEX "automation_staff_tasks_resort_id_status_created_at_idx"
ON "automation_staff_tasks"("resort_id", "status", "created_at");

CREATE INDEX "automation_staff_tasks_resort_id_assigned_to_user_id_status_idx"
ON "automation_staff_tasks"("resort_id", "assigned_to_user_id", "status");

CREATE FUNCTION "enqueue_automation_event"(
  "event_resort_id" UUID,
  "event_key" TEXT,
  "event_type" TEXT,
  "event_payload" JSONB
) RETURNS VOID AS $$
BEGIN
  INSERT INTO "automation_events" ("resort_id", "event_key", "trigger_type", "payload")
  VALUES ("event_resort_id", "event_key", "event_type", "event_payload")
  ON CONFLICT ("resort_id", "event_key") DO NOTHING;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "capture_booking_automation_events"() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM "enqueue_automation_event"(
      NEW."resort_id",
      'booking.new:' || NEW."id"::TEXT,
      'new_booking',
      jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
    );
    IF NEW."status" = 'confirmed' THEN
      PERFORM "enqueue_automation_event"(
        NEW."resort_id",
        'booking.confirmed:' || NEW."id"::TEXT,
        'booking_confirmed',
        jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
      );
    END IF;
  ELSE
    IF NEW."status" IS DISTINCT FROM OLD."status" THEN
      IF NEW."status" = 'confirmed' THEN
        PERFORM "enqueue_automation_event"(
          NEW."resort_id",
          'booking.confirmed:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
          'booking_confirmed',
          jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
        );
      ELSIF NEW."status" IN ('cancelled', 'canceled') THEN
        PERFORM "enqueue_automation_event"(
          NEW."resort_id",
          'booking.cancelled:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
          'booking_cancelled',
          jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
        );
      ELSIF NEW."status" IN ('checked_in', 'in_house') THEN
        PERFORM "enqueue_automation_event"(
          NEW."resort_id",
          'booking.checkin:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
          'guest_check_in',
          jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
        );
      ELSIF NEW."status" = 'checked_out' THEN
        PERFORM "enqueue_automation_event"(
          NEW."resort_id",
          'booking.checkout:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
          'guest_check_out',
          jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
        );
      ELSE
        PERFORM "enqueue_automation_event"(
          NEW."resort_id",
          'booking.modified:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
          'booking_modified',
          jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
        );
      END IF;
    ELSIF NEW."check_in" IS DISTINCT FROM OLD."check_in"
       OR NEW."check_out" IS DISTINCT FROM OLD."check_out" THEN
      PERFORM "enqueue_automation_event"(
        NEW."resort_id",
        'booking.modified:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
        'booking_modified',
        jsonb_build_object('bookingId', NEW."id", 'guestId', NEW."guest_id")
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "bookings_capture_automation_events"
AFTER INSERT OR UPDATE ON "bookings"
FOR EACH ROW EXECUTE FUNCTION "capture_booking_automation_events"();

CREATE FUNCTION "capture_payment_automation_events"() RETURNS TRIGGER AS $$
DECLARE
  "old_status" TEXT := NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    "old_status" := OLD."status";
    IF NEW."status" IS NOT DISTINCT FROM OLD."status" THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW."status" IN ('succeeded', 'paid', 'completed') AND "old_status" IS DISTINCT FROM NEW."status" THEN
    PERFORM "enqueue_automation_event"(
      NEW."resort_id",
      'payment.received:' || NEW."id"::TEXT || ':' || NEW."status",
      'payment_received',
      jsonb_build_object('paymentId', NEW."id", 'bookingId', NEW."booking_id")
    );
  ELSIF NEW."status" = 'failed' AND "old_status" IS DISTINCT FROM NEW."status" THEN
    PERFORM "enqueue_automation_event"(
      NEW."resort_id",
      'payment.failed:' || NEW."id"::TEXT || ':' || NEW."updated_at"::TEXT,
      'payment_failed',
      jsonb_build_object('paymentId', NEW."id", 'bookingId', NEW."booking_id")
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "payments_capture_automation_events"
AFTER INSERT OR UPDATE ON "payments"
FOR EACH ROW EXECUTE FUNCTION "capture_payment_automation_events"();

CREATE FUNCTION "capture_service_request_automation_event"() RETURNS TRIGGER AS $$
BEGIN
  PERFORM "enqueue_automation_event"(
    NEW."resort_id",
    'service_request.created:' || NEW."id"::TEXT,
    'service_request_created',
    jsonb_build_object(
      'serviceRequestId', NEW."id",
      'bookingId', NEW."booking_id",
      'guestId', NEW."guest_id"
    )
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "service_requests_capture_automation_event"
AFTER INSERT ON "service_requests"
FOR EACH ROW EXECUTE FUNCTION "capture_service_request_automation_event"();

CREATE FUNCTION "capture_enquiry_automation_event"() RETURNS TRIGGER AS $$
BEGIN
  PERFORM "enqueue_automation_event"(
    NEW."resort_id",
    'enquiry.created:' || NEW."id"::TEXT,
    'new_enquiry',
    jsonb_build_object('enquiryId', NEW."id", 'guestId', NEW."guest_id")
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "enquiries_capture_automation_event"
AFTER INSERT ON "enquiries"
FOR EACH ROW EXECUTE FUNCTION "capture_enquiry_automation_event"();

CREATE FUNCTION "capture_review_automation_event"() RETURNS TRIGGER AS $$
BEGIN
  PERFORM "enqueue_automation_event"(
    NEW."resort_id",
    'review.received:' || NEW."id"::TEXT,
    'guest_review_received',
    jsonb_build_object(
      'reviewId', NEW."id",
      'bookingId', NEW."booking_id",
      'guestId', NEW."guest_id"
    )
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "reviews_capture_automation_event"
AFTER INSERT ON "reviews"
FOR EACH ROW EXECUTE FUNCTION "capture_review_automation_event"();
