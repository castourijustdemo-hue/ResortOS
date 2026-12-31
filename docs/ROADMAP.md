# Development Roadmap

## Phase 0 - Approval and discovery

- Approve product scope and initial launch market.
- Decide payment, OTA and communication providers.
- Approve currencies, tax, locale and property data model.
- Confirm RTO/RPO/SLA and data residency.
- Approve architecture and security baseline.
- Select first implementation module.

Exit: signed architecture decision and approved first module.

## Phase 1 - Foundation

- Monorepo, linting, formatting and CI.
- NestJS application and Prisma schema.
- PostgreSQL migrations and RLS baseline.
- Session authentication and tenant context.
- Audit logging and OpenAPI.
- Docker compose for local development.
- Baseline security and tenant-isolation tests.

Exit: tenant-isolated authenticated API with automated checks.

## Phase 2 - Resort and identity

- Resort lifecycle and domain resolution.
- Staff membership and RBAC.
- Guest profile and consent.
- Property configuration.
- Resort administration shell.

Exit: authorized staff can manage a property without cross-resort access.

## Phase 3 - Inventory, rates and booking

- Room categories, physical rooms and inventory.
- Effective-dated rates and restrictions.
- Availability and booking hold.
- Idempotent booking transaction.
- Booking status state machine.
- Public booking UI.

Exit: concurrency-tested booking flow with audit and rollback behavior.

## Phase 4 - Payment and communications

- Payment provider adapter and reconciliation.
- Payment intents, webhooks and refunds.
- Email/SMS/WhatsApp adapters.
- Transactional outbox and queue workers.
- Approved communication templates.

Exit: reliable payment and notification flow with replay tests.

## Phase 5 - CMS and guest portal

- CMS workflow and media storage.
- Public branded website.
- Domain routing and cache behavior.
- Guest authentication and booking view.
- Guest cancellation/request rules.

Exit: property website and guest portal operate on tenant-scoped content.

## Phase 6 - Operations

- Housekeeping tasks and room status.
- Maintenance requests and assignments.
- Operational dashboards.
- Staff mobile/responsive workflows.

Exit: validated housekeeping and maintenance operations.

## Phase 7 - Reporting and channel management

- Reporting projections and exports.
- Revenue and occupancy reports.
- Provider capability declarations.
- Initial OTA adapter(s).
- Channel mapping and reconciliation.

Exit: approved provider capabilities operate with monitoring and retries.

## Phase 8 - Automation and AI

- n8n event integration with scoped APIs.
- Workflow approval and audit.
- Grounded AI assistant.
- Human handoff and tool policy.

Exit: workflows and AI actions are bounded, auditable and opt-in.

## Phase 9 - Commercial readiness

- Platform super administration.
- Subscription/billing decisions.
- Support and incident procedures.
- Load, DR and penetration tests.
- Production deployment and runbooks.

Exit: go-live approval.

## Phase 10 - Individual resort packages and white-label control plane

- Package catalogue for Website Starter, Resort Professional, Resort
  Enterprise, Dedicated Deployment and White-Label Ownership.
- Per-package modules, usage limits, integrations, service levels, pricing,
  setup fees, deployment model and explicit contractual licence terms.
- Transactional resort onboarding for business/contact data, branding/domain,
  room categories/inventory, rates, facilities, media references and encrypted
  payment, WhatsApp and OTA settings.
- Tenant-scoped customer package, renewal, invoice download, integration and
  support/request dashboard.
- Platform deployment lifecycle, customer request triage, subscription
  renewal, invoices and controlled module entitlements.
- API-level entitlement checks and row-level isolation tests for package
  modules and customer data.
- Connect the dedicated/hybrid control-plane records to a reviewed cloud
  provisioning adapter and verify DNS/TLS before production activation.

Exit: a shared tenant can be commercially provisioned and managed end to end;
dedicated/hybrid deployments are audited and cannot be marked ready before
their infrastructure endpoint is configured. No resort-specific source fork
is permitted.

## Recommended first module

Implement the foundation plus a minimal tenant/resort module. It proves tenant
resolution, session authentication, RBAC, RLS, audit and OpenAPI before booking
or payment complexity is introduced.
