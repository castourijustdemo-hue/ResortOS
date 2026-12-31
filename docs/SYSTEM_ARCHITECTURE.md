# System Architecture

## 1. Architecture summary

Castouri ResortOS uses a modular monolith as the initial deployment unit. The
backend is organized into bounded modules that can later become services. This
reduces operational complexity while preserving module boundaries.

The platform uses:

- Next.js applications for public websites, resort administration, guest portal
  and platform administration.
- NestJS for application APIs and domain services.
- PostgreSQL as the system of record.
- Prisma for typed database access.
- Redis and a queue framework for background work.
- S3-compatible storage for media and exports.
- n8n for opt-in workflow automation after committed events.

## 2. Logical architecture

```mermaid
flowchart LR
    Guest[Guest / Public Visitor]
    Staff[Resort Staff]
    Platform[Platform Operator]
    Provider[External Providers]

    Guest --> Web[Next.js Public and Guest Apps]
    Staff --> Admin[Next.js Resort Admin]
    Platform --> Super[Next.js Platform Admin]

    Web --> Gateway[API Gateway / BFF]
    Admin --> Gateway
    Super --> Gateway

    Gateway --> API[NestJS Application API]
    API --> Auth[Auth / Session]
    API --> Tenant[Tenant Context]
    API --> Booking[Booking Domain]
    API --> Inventory[Inventory Domain]
    API --> CRM[CRM Domain]
    API --> CMS[CMS Domain]
    API --> Ops[Operations Domain]
    API --> Reporting[Reporting Domain]

    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis / Queue)]
    API --> S3[(S3-compatible Storage)]
    API --> Outbox[Transactional Outbox]

    Outbox --> Worker[Background Workers]
    Worker --> Mail[Email Provider]
    Worker --> Messaging[WhatsApp / SMS Provider]
    Worker --> n8n[n8n Workflow Automation]
    Worker --> OTA[OTA / Channel Adapters]
    Provider --> API
```

## 3. Backend decision

NestJS is selected over FastAPI because the product requires a strongly typed,
TypeScript-aligned backend, dependency injection, modular boundaries and
OpenAPI support. It also reduces language and tooling fragmentation with the
frontend. FastAPI remains a possible future service choice for Python-specific
AI workloads, but it is not the initial application backend.

## 4. Tenant isolation

- Tenant resolution happens before domain authorization.
- `resort_id` is present on every tenant-scoped table.
- The application sets PostgreSQL tenant context for each request/session.
- RLS policies enforce tenant context on tenant-scoped tables.
- Repository helpers require tenant context and reject missing context.
- Platform roles use a separate, audited privileged database path.
- Cross-tenant object keys and provider credentials are prohibited.

Resort staff sessions are bound to an active resort membership selected from
the authenticated user's memberships. A client-supplied resort identifier is
validated against that membership before a session is issued; subsequent
tenant-scoped requests use the resort ID stored in the session. Users with
multiple memberships must choose one of the returned authorized resorts.

## 5. Transaction and event model

Critical booking, payment and inventory operations execute in database
transactions. A transactional outbox writes domain events in the same transaction
as the state change. Workers publish committed events to queues and n8n.

No n8n workflow is allowed to directly update booking, payment or inventory
tables. External workflow actions must call application APIs with a scoped
service identity and idempotency key.

## 6. Application boundaries

- Public website: published CMS content and availability. Local development
  selects one resort with `RESORT_SLUG` in `apps/public-web/.env.local`.
  Production selects a resort by its verified request domain; URL query slugs
  are not used to switch tenants.
- Resort administration: staff-facing property operations.
- Platform administration: tenant lifecycle and privileged support.
- Booking engine: search, hold, booking and cancellation.
- CRM: guest profiles, consent and segments.
- OTA integration: provider adapters and synchronization.
- Automation: approved event-driven workflows.
- Guest portal: authenticated guest experience.
- Reporting: tenant-scoped projections and exports.

## 7. Deployment

Initial deployment uses Docker images and a managed PostgreSQL service. The
application may run as a modular monolith behind a load balancer. Separate
workers consume queue jobs. Object storage, Redis and managed secrets are
external services.

Separate production, staging and development environments are required.
Infrastructure configuration should be reproducible and reviewed.

## 8. Scalability and failure handling

- Stateless application instances use shared sessions or a session store.
- Database and Redis are independently scalable.
- Queue consumers are horizontally scalable.
- A dead-letter queue records exhausted jobs.
- Provider failures are retryable, observable and bounded.
- Reporting projections do not block transactional writes.

## 9. Commercial packages and tenant deployments

`SubscriptionPlan` is the package catalogue: each record has a contractual
package type, module entitlements, usage limits, optional integrations, service
levels, implementation fee, billing prices, deployment model and explicit
licence terms. `Subscription` records the resort's commercial term and
per-resort module overrides. `SubscriptionInvoice` records recurring, setup,
add-on and custom-development charges; recording a payment reference is not
payment processing.

Provisioning atomically creates the resort, website branding, custom-domain
record, subscription, onboarding profile and deployment record. Shared
tenants are provisioned in the central application with resort-scoped database
records and RLS. Dedicated and hybrid deployment records remain in
`requested`/`provisioning` until the infrastructure operator supplies a
verified HTTPS endpoint and completes the external deployment. A dedicated
application/database cannot be created by database metadata alone; the
deployment API is the control-plane handoff, not a cloud-provider adapter.

Payment, WhatsApp/communications and OTA onboarding credentials are encrypted
with their existing purpose-specific encryption keys. Credential ciphertext
is never returned by owner or platform read APIs. White-label rights,
dedicated deployment licences, source-code licensing and IP transfer are
separate contract metadata; no source access or ownership is implied by a
package type.

Resort support, module, add-on and customization requests are stored with
`resort_id`, audited and protected by PostgreSQL row-level security. Customer
invoice downloads are scoped to the current resort and rendered by the API.
