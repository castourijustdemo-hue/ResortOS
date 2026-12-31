# Multi-Tenant Database Foundation

## Scope

This foundation implements the database schema, tenant isolation controls,
development seed data and API isolation test for Castouri ResortOS. It does not
implement booking, payment, OTA or operational workflows.

## Schema source and migrations

- Prisma schema: `prisma/schema.prisma`
- Foundation migration: `prisma/migrations/0001_foundation`
- Multi-tenant migration: `prisma/migrations/0002_multi_tenant_foundation`
- Application-role grant: `prisma/migrations/0003_grant_tenant_app_role`
- Seed: `prisma/seed.js`
- ERD: `docs/DATABASE_ERD.md`

Run:

```powershell
pnpm db:generate
pnpm db:deploy
pnpm db:seed
```

`SEED_PASSWORD` must be set in the environment before seeding. It is never
stored in the repository.

## Tenant model

The tenant key is `resort_id` for tenant-owned tables. The `resorts` table uses
`id` as its tenant key.

Every tenant-owned table has:

- A UUID primary key.
- A `resort_id` foreign key to `resorts`.
- `created_at` and `updated_at`.
- Relevant status fields.
- Appropriate tenant and status indexes.

The following entities are global:

- `users`
- `roles`
- `permissions`
- `role_permissions`
- `ota_channels`

`audit_logs` and `platform_settings` support nullable resort context for
platform-level records.

## Database isolation

Migration `0002` creates the `castouri_app` database role and enables PostgreSQL
row-level security on every tenant-owned table.

The application role:

- Has only table SELECT privileges needed by the foundation API.
- Cannot set its own resort context without the `app.set_resort_context`
  security-definer function.
- Is switched into using `SET ROLE castouri_app`.
- Is reset using `RESET ROLE` at the end of each tenant transaction.

Tenant policies use:

```sql
resort_id = app.current_resort_id()
```

The `resorts` table uses:

```sql
id = app.current_resort_id()
```

The context is transaction-local. A missing context returns no tenant rows.

Commercial provisioning records (`resort_provisioning`, `resort_deployments`
and `resort_customer_requests`) use the same `resort_id` policy. Onboarding
stores business/contact details, room categories and inventory, pricing,
facilities, media references and integration settings under the resort.
Integration credentials are encrypted before persistence and excluded from read
responses. Packages are platform-managed; customer-facing queries are scoped to
the authenticated resort ID.

## API isolation

The foundation API uses a server-side opaque session:

1. `POST /api/v1/auth/login` verifies the email/password and active resort
   membership.
2. It creates a `user_sessions` record and sets an HttpOnly, SameSite=Strict
   cookie.
3. `SessionGuard` resolves the session and sets `request.auth.resortId`.
4. `ResortService` rejects any requested resort ID that differs from the session
   resort.
5. `TenantContextService` sets database context and queries through RLS.

The test sends a resort A cookie and manipulates the requested URL to resort B.
The request is denied with `403`.

## UTC, currencies and time zones

- Database timestamps use `TIMESTAMPTZ(6)` and are stored in UTC.
- Local property dates use PostgreSQL `DATE`.
- Each resort has `timezone` and `currency`.
- Monetary fields use `DECIMAL(12,2)`.
- Booking status and payment status are separate fields.

## Inventory and room model

- `room_types` represents room categories.
- `rooms` represents individual physical rooms.
- `room_inventory` is date-based and has a unique
  `(resort_id, room_type_id, date)` key.
- `rate_plans` and `seasonal_rates` support effective-dated pricing.
- `booking_items` can reference a room type and optionally a physical room.

## Deletion and archival policy

- Soft deletion is used for Resort, ResortDomain, Guest, RoomType, Room,
  RatePlan, Coupon, Service, AutomationWorkflow, OTAConnection, Campaign and
  Subscription.
- Archival is used for historical booking and payment records.
- Booking, payment and refund records are never hard deleted.
- Transient operational logs can be purged according to a future retention
  policy, but only after the audit and reconciliation requirements are defined.
- Child records use `CASCADE` only where deletion is safe; tenant-critical
  records use `RESTRICT`.
- Platform administration is a separate privileged path with explicit audit.

## Seed and test data

The seed creates two independent resorts:

- Resort A: `11111111-1111-4111-8111-111111111111`
- Resort B: `22222222-2222-4222-8222-222222222222`

Each resort receives a staff user, guest, room type, room, rate plan,
inventory, booking, payment, service request, automation workflow and
operational tasks.

The seed password comes from `SEED_PASSWORD`. The test password is set only in
the test command environment.

## Isolation test

Run:

```powershell
$env:DATABASE_URL = "..."
$env:SEED_PASSWORD = "..."
pnpm --filter @castouri/api test:e2e
```

The test verifies:

- A resort A session can read resort A.
- The same session cannot manipulate the URL to read resort B.
- A request without a session is rejected.

## Remaining work

- Add RBAC permission checks to the tenant API.
- Add CSRF protection for cookie-authenticated mutations.
- Add session rotation and revocation policies.
- Add database backup and retention procedures.
- Add platform-level privileged access with explicit audit.
- Connect dedicated/hybrid deployment records to an approved infrastructure
  provisioning provider. Until then, these deployments require an operator
  handoff and remain non-ready.
- Automate DNS/TLS verification and billing-provider payment collection.
