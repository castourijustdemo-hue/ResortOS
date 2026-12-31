# API Module Plan

## API principles

- REST/JSON with OpenAPI 3.
- Route prefixes: `/public`, `/resort`, `/guest`, `/platform` and `/internal`.
- Stable error shape and request correlation ID.
- Pagination and deterministic ordering.
- Idempotency keys for critical writes.
- Tenant context derived and verified on every request.
- API versioning starts with `/v1`.

## Module endpoints

### Tenant and domains

- `GET /public/v1/resort/context`
- `POST /platform/v1/resorts`
- `PATCH /platform/v1/resorts/{resortId}`
- `POST /platform/v1/resorts/{resortId}/domains`
- `POST /platform/v1/resorts/{resortId}/domains/{domainId}/verify`

### Authentication and authorization

- `POST /public/v1/auth/login`
- `POST /public/v1/auth/logout`
- `POST /public/v1/auth/session/refresh`
- `GET /resort/v1/me`
- `GET /resort/v1/permissions`

### CMS

- `GET /public/v1/content`
- `POST /resort/v1/content`
- `POST /resort/v1/content/{id}/submit`
- `POST /resort/v1/content/{id}/publish`

### Inventory and rates

- `GET /public/v1/availability`
- `GET /resort/v1/inventory`
- `PUT /resort/v1/inventory/days`
- `POST /resort/v1/rate-plans`
- `PUT /resort/v1/rate-plans/{id}/days`

### Booking

- `POST /public/v1/booking-holds`
- `POST /public/v1/bookings` with `Idempotency-Key`
- `GET /guest/v1/bookings/{reference}`
- `POST /guest/v1/bookings/{reference}/cancel`
- `POST /resort/v1/bookings/{id}/cancel`
- `POST /resort/v1/bookings/{id}/assign-room`

### Payment

- `POST /public/v1/payments/intents` with `Idempotency-Key`
- `POST /public/v1/payments/webhooks/{provider}`
- `POST /resort/v1/payments/{id}/refund`

Provider webhooks are verified, deduplicated and reconciled by the backend.

### CRM and guest portal

- `GET /resort/v1/guests`
- `GET /resort/v1/guests/{id}`
- `PATCH /resort/v1/guests/{id}/consent`
- `GET /guest/v1/profile`
- `PATCH /guest/v1/profile`

### Operations

- `GET /api/v1/resort-operations/housekeeping/workboard`
- `GET /api/v1/resort-operations/housekeeping/tasks`
- `POST /api/v1/resort-operations/housekeeping/tasks`
- `PATCH /api/v1/resort-operations/housekeeping/tasks/{id}`
- `PATCH /api/v1/resort-operations/housekeeping/rooms/{id}/status`
- `GET /api/v1/resort-operations/maintenance/tasks`
- `POST /api/v1/resort-operations/maintenance/tasks`
- `PATCH /api/v1/resort-operations/maintenance/tasks/{id}`
- `POST /api/v1/resort-operations/maintenance/tasks/{id}/expenses`
- `POST /api/v1/resort-operations/maintenance/tasks/{id}/photos`
- `GET /api/v1/resort-operations/maintenance/recurring`

Room housekeeping state and operational availability are separate fields and
endpoints. Maintenance capacity blocking is explicit and audited.

### OTA and channel

- `POST /resort/v1/provider-connections`
- `POST /resort/v1/provider-connections/{id}/test`
- `POST /resort/v1/provider-connections/{id}/sync`
- `GET /resort/v1/provider-connections/{id}/sync-results`

Exact provider operations are determined from adapter capability declarations.

### Automation

- `GET /api/v1/resort-operations/automation/workflows`
- `POST /api/v1/resort-operations/automation/workflows`
- `PATCH /api/v1/resort-operations/automation/workflows/{id}`
- `GET /api/v1/resort-operations/automation/workflows/{id}/versions`
- `POST /api/v1/resort-operations/automation/workflows/{id}/activate`
- `POST /api/v1/resort-operations/automation/workflows/{id}/pause`
- `POST /api/v1/resort-operations/automation/workflows/{id}/test` (side-effect-free dry run)
- `GET /api/v1/resort-operations/automation/executions`
- `POST /api/v1/resort-operations/automation/executions/{id}/retry`
- `GET /api/v1/resort-operations/automation/staff-tasks`
- `PATCH /api/v1/resort-operations/automation/staff-tasks/{id}`

Database triggers write business events to a tenant-scoped automation outbox in
the source transaction. Redis/BullMQ dispatches and executes workflows with
bounded exponential retry; execution keys, immutable workflow versions, action
records, and communication idempotency keys prevent duplicate side effects.
Workflow edits create a new draft version; only explicitly activated versions
run. Marketing messages still require channel-specific guest consent and
approved WhatsApp templates. Webhooks are HTTPS-only and pinned to resolved
public addresses.

### Reporting

- `GET /resort/v1/reports/summary`
- `POST /resort/v1/reports/exports`
- `GET /resort/v1/reports/exports/{id}`

## API acceptance rules

- OpenAPI documents all request, response and error schemas.
- Mutating endpoints require authorization and audit behavior.
- Idempotency keys are scoped to tenant, endpoint and actor.
- Cross-resort IDs are rejected.
- Public endpoints enforce rate limits and bot protection.
