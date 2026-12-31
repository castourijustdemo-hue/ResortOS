# Security and Testing Strategy

## Security principles

- Secure-by-default configuration.
- Least privilege for users, services and database roles.
- Defense in depth for tenant isolation.
- Explicit approval for privileged access.
- No secrets or personal data in logs.
- No critical operation delegated to n8n.

## Authentication and session security

- Opaque server-side sessions with hashed tokens and HttpOnly, SameSite cookies.
- Cookie-authenticated mutations require a matching CSRF cookie/header pair.
- Passwords use scrypt; password reset and email verification tokens are
  single-use, hashed at rest, and expire.
- Optional TOTP MFA secrets use AES-256-GCM encryption.
- Login attempts are rate-limited per IP and persisted failure counts also
  constrain repeated email/IP attempts.
- Platform, resort staff and guest sessions use separate scopes and membership
  checks.
- Role permissions are resolved server-side on each request; privileged role
  assignment has an additional hierarchy rule and protects the last Super Admin.
- SMTP is required for password resets, email verification and staff invitations.

## Tenant isolation controls

- Tenant context is resolved and verified before authorization.
- Every tenant-scoped query includes `resort_id`.
- PostgreSQL RLS is enabled on tenant-scoped tables.
- Repository tests verify missing tenant context is rejected.
- Cross-resort IDs are tested for every mutating endpoint.
- Object storage keys include tenant identifiers.

## Secrets and provider security

- Secrets are stored in managed secret storage or encrypted database fields.
- Provider credentials are tenant-scoped.
- Webhook signatures are verified and replay windows enforced.
- Provider payload logs exclude secrets and unnecessary PII.
- Key rotation procedures are documented.

## Application security

- Input validation and output encoding.
- Rate limits for auth, public search and webhook endpoints.
- Security headers and strict CSP.
- Dependency and container scanning.
- Static application security testing.
- Penetration testing before production.

## Testing layers

### Unit tests

- Domain state transitions.
- Permission policy rules.
- Idempotency conflict handling.
- Pricing and availability calculations.
- Provider capability declarations.

### Integration tests

- Database transactions and RLS.
- Session and tenant resolution.
- Queue delivery and replay.
- Provider adapters using contract fixtures.
- Object storage and signed URL behavior.

### End-to-end tests

- Public availability and booking.
- Resort admin operations.
- Guest portal access.
- Cross-resort denial.
- Payment reconciliation using approved test environments.

### Concurrency tests

- Two simultaneous bookings for the last room.
- Concurrent inventory and rate updates.
- Duplicate request retries.
- Queue replay and duplicate event processing.

### Security tests

- Authorization matrix coverage.
- Tenant bypass attempts.
- CSRF and session fixation.
- Webhook signature and replay.
- Prompt injection and AI tool authorization.
- Secret leakage in logs and errors.

## Test data and environments

- Synthetic or anonymized test data only.
- Separate development, staging and production.
- No production credentials in test environments.
- Provider test accounts are used only when the provider supports them.

## Observability

- Structured logs with correlation IDs.
- Metrics for booking, payment, queue and provider failures.
- Audit trail for sensitive operations.
- Alerts for tenant-context failures and repeated auth abuse.
- Dashboards for availability, booking and integration health.

## Release gates

- All required tests pass.
- No open critical/high security findings.
- Tenant-isolation tests pass.
- Backups and restore procedure are verified.
- Runbooks and rollback procedure are approved.
