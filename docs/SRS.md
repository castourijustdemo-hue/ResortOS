# Software Requirements Specification

## 1. Purpose and scope

This SRS defines the initial system requirements for Castouri ResortOS. It is
designed to be reviewed before implementation and to be refined as decisions
are approved.

## 2. System actors

- Guest
- Property staff
- Property administrator
- Platform administrator
- External provider
- Automation workflow
- Support operator

## 3. Functional requirements

### 3.1 Tenant resolution

- SRS-TR-01: Resolve the tenant from an authenticated session, verified property
  domain or explicit tenant context.
- SRS-TR-02: Reject ambiguous or unverified tenant resolution.
- SRS-TR-03: Every tenant-scoped query must include a tenant identifier.
- SRS-TR-04: Application database sessions must set tenant context for RLS.

### 3.2 Authentication and authorization

- SRS-AUTH-01: Use secure server-side sessions and CSRF protection.
- SRS-AUTH-02: Password authentication must use a modern password hash.
- SRS-AUTH-03: Support MFA as a later approved security requirement.
- SRS-AUTH-04: Authorization checks must use role and permission policies.
- SRS-AUTH-05: Platform operators require a separate privileged path.

### 3.3 Booking

- SRS-BK-01: Availability calculations are tenant-scoped and time-zone aware.
- SRS-BK-02: Booking creation uses a database transaction.
- SRS-BK-03: Booking creation accepts an idempotency key.
- SRS-BK-04: Retries with the same key and payload return the original result.
- SRS-BK-05: Conflicting retries are rejected.
- SRS-BK-06: Inventory changes are atomically committed with booking state.
- SRS-BK-07: Booking status transitions follow an approved state machine.
- SRS-BK-08: Payment state is independent from booking state and reconciled.

### 3.4 Inventory and rates

- SRS-INV-01: Maintain category, room and inventory calendar records.
- SRS-INV-02: Prevent overlapping inventory writes from creating invalid totals.
- SRS-INV-03: Preserve effective-dated rate and restriction history.
- SRS-INV-04: Provide a read-only projection for public availability.

### 3.5 CMS and public website

- SRS-CMS-01: Content has draft, review and published states.
- SRS-CMS-02: Published content is tenant-scoped and cacheable.
- SRS-CMS-03: Custom domains require ownership verification.
- SRS-CMS-04: Public pages must not expose staff or internal APIs.

### 3.6 Automation

- SRS-AUTO-01: n8n consumes durable application events through approved APIs.
- SRS-AUTO-02: n8n cannot mutate booking, payment or inventory directly.
- SRS-AUTO-03: Workflow actions require idempotency and audit records.
- SRS-AUTO-04: Operational events are emitted only after database commit.

### 3.7 Integrations

- SRS-INT-01: Each provider has an adapter and capability declaration.
- SRS-INT-02: Unsupported provider operations return a clear unsupported result.
- SRS-INT-03: Provider credentials are encrypted and tenant-scoped.
- SRS-INT-04: Integration retries use exponential backoff and bounded attempts.
- SRS-INT-05: Provider payloads and secrets are not written to general logs.

### 3.8 Audit

- SRS-AUD-01: Record actor, tenant, action, target, time and result.
- SRS-AUD-02: Record before/after values for sensitive mutations.
- SRS-AUD-03: Audit records are append-only to application roles.
- SRS-AUD-04: Emergency access is time-bound and reviewed.

## 4. Data requirements

- PostgreSQL is the primary system of record.
- Every tenant-scoped table has `resort_id` or `tenant_id`.
- Prisma is the application ORM.
- PostgreSQL RLS is a defense-in-depth control, not a substitute for application checks.
- Sensitive values use application-level encryption or managed KMS-backed encryption.
- Object storage stores media and exports using tenant-prefixed keys.

## 5. Interface requirements

- REST APIs use JSON and OpenAPI 3.
- Public, resort, platform and guest APIs have separate route prefixes.
- Errors use a stable machine-readable shape.
- Time values use ISO-8601 UTC; local dates use the property time zone.
- APIs support pagination, filtering and stable ordering.

## 6. Reliability and performance requirements

- Critical writes are transactional and idempotent.
- Background jobs are durable and retryable.
- Job handlers are idempotent and have dead-letter handling.
- Availability queries are indexed and load tested.
- Recovery objectives and availability targets require business approval.

## 7. Security requirements

- Secure cookies, CSRF protection and session rotation.
- Tenant context validation on every request.
- Least-privilege database roles.
- Secrets from environment or managed secret storage.
- Encryption in transit and at rest.
- Rate limits for public and authentication endpoints.
- Security logging and alerting.

## 8. Missing requirements and technical risks

### Missing requirements

- Exact launch geography, currencies and tax/VAT rules.
- Payment provider and refund/capture behavior.
- OTA providers and capabilities.
- Domain, DNS and certificate ownership model.
- Supported property types and room-unit complexity.
- Housekeeping and maintenance workflows.
- SLA, RTO and RPO targets.
- Data residency and retention periods.
- Accessibility target and localization scope.
- Subscription and billing model.
- AI model, training/data policy and acceptable guest actions.

### Technical risks

- RLS misconfiguration or tenant context leakage.
- Concurrent availability and rate updates.
- Provider API drift and undocumented behavior.
- Payment and booking state reconciliation.
- Cross-region latency and database scaling.
- Domain routing and tenant resolution ambiguity.
- AI hallucination or tool abuse.
- Migration complexity for existing property data.
- Queue replay causing duplicate side effects.

## 9. Acceptance basis

The first module is accepted only after approved functional tests, security tests,
tenant-isolation tests, observability checks and documented operational steps.
