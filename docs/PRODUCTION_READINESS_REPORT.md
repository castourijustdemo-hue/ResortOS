# Castouri ResortOS Production Readiness Review

**Review date:** 2026-12-22  
**Decision:** **Not production-ready. Do not approve a production launch.**

This review covers the repository, its current automated checks, and the
documented deployment/integration state. It did not inspect populated
environment files, connect to a database, contact external providers, perform a
penetration test, or deploy the system. Findings below distinguish code-level
risks from acceptance tests that still need to be run.

## Executive summary

All workspace projects build. The API unit suite and public-web tests pass when
run in isolation. However, the standard quality gates are not green: ESLint
reports 11 errors, Prettier reports one file, and the normal parallel test run
hit Vitest worker-start timeouts. More importantly, payment settlement does not
validate provider-reported amount/currency, tenant isolation is not uniformly
enforced through the documented RLS path, and privileged accounts are not
required to use MFA.

Production deployment, recovery, load, security, and provider acceptance tests
remain incomplete. OTA production connectivity is explicitly absent. These are
release blockers, not evidence that the whole product is ready.

## Findings

### High-priority release blockers

1. **Payment webhooks can settle a payment without matching the provider amount
   and currency.** `PaymentsService` normalizes provider currency but does not
   retain/compare a provider payment amount, and the webhook handler changes a
   payment to `succeeded` based on event status. Booking payment totals are then
   calculated using the application's expected payment amount. Add provider
   amount/currency matching and rejection/reconciliation handling before
   settlement, with tests for mismatches, partial payments, duplicates, and
   retries. See [`payments.service.ts`](../apps/api/src/payments/payments.service.ts)
   and [`payment-provider.client.ts`](../apps/api/src/payments/payment-provider.client.ts).

2. **The database RLS guarantee is not applied consistently.**
   [`TenantContextService`](../apps/api/src/tenant/tenant-context.service.ts)
   sets the PostgreSQL role and resort context, but its only caller is
   [`ResortRepository`](../apps/api/src/tenant/resort.repository.ts). Most
   feature services query `PrismaService` directly. Therefore the documented RLS
   control is not a uniform enforcement layer: correctness depends on manual
   tenant filters, and the production database role/context behavior has not
   been demonstrated. Test every tenant-scoped read and mutation across two
   resorts using the actual least-privilege application role. See
   [`0002_multi_tenant_foundation`](../prisma/migrations/0002_multi_tenant_foundation/migration.sql)
   and [`MULTI_TENANT_DATABASE.md`](./MULTI_TENANT_DATABASE.md).

3. **MFA is optional for platform and other privileged users.** Login only
   requires a TOTP code when the account has already enabled MFA; no policy
   requires Super Admin or other high-impact roles to enroll. Enforce MFA for
   those roles and test enrollment, recovery, revocation, and login enforcement.
   See [`auth.service.ts`](../apps/api/src/auth/auth.service.ts).

4. **The production public-web container has a broken API URL configuration
   path.** `NEXT_PUBLIC_API_URL` is used by browser-side code, but the Docker
   web image does not provide it at build time; Compose supplies it only at
   runtime. Next.js public variables are embedded during build. The fallback is
   `http://localhost:3001/api`, which points to the visitor's machine; the
   Compose value `http://api:3001/api` is an internal service hostname that a
   visitor's browser cannot resolve. Supply a browser-reachable HTTPS API URL
   at build time and a separate server-only internal URL where needed. See
   [`web.Dockerfile`](../infrastructure/docker/web.Dockerfile),
   [`docker-compose.yml`](../docker-compose.yml), and
   [`site.tsx`](../apps/public-web/app/site.tsx).

5. **The standard release quality gates currently fail.** `pnpm lint` reports
   11 ESLint errors and `pnpm format:check` reports a formatting error. The CI
   workflow runs both checks, so a clean release gate is not currently
   demonstrated. Resolve the findings listed in the test results below and
   rerun CI. See [`ci.yml`](../.github/workflows/ci.yml).

6. **OTA production operations are not implemented.** The connector registry
   is empty; Booking.com support is limited to an explicitly enabled,
   read-only test-property check. Reservation ingestion/modification/
   cancellation, production acknowledgements/recovery, and outbound rates and
   availability are unavailable. Do not advertise or enable OTA sync until
   provider access, implementation, certification, and end-to-end tests are
   complete. See
   [`OTA_PRODUCTION_INTEGRATION_READINESS.md`](./OTA_PRODUCTION_INTEGRATION_READINESS.md).

7. **Production recovery and operational controls are unproven.** The repository
   contains no verified backup/restore run, RTO/RPO, production TLS/reverse
   proxy, alerting/metrics/error-tracking configuration, or deployment/rollback
   pipeline. Compose exposes HTTP services and is primarily a local stack; it
   is not by itself a production deployment design. Add and rehearse these
   controls before storing live guest, booking, or payment data.

### Additional security and reliability gaps

- **Rate limiting is selective and in-process.** `ThrottlerGuard` is attached
  to selected routes and uses the default process-local store. It is not a
  shared limit across replicas and does not protect every expensive/public
  endpoint. Add edge and shared distributed limits, with explicit policies for
  authentication, booking, AI, and webhooks.
- **Privileged API input validation is distributed across services.** The API
  bootstrap does not enable a global `ValidationPipe`; many controllers accept
  generic records. Keep the existing domain validation, but introduce
  consistent DTO validation and test unknown fields, malformed nested values,
  size limits, and boundary cases.
- **Security response headers are incomplete.** No CSP, HSTS, or
  frame/content-type policy is configured in the inspected API bootstrap or
  Next configs. Set them at the application or trusted edge and verify them in
  deployed responses. Cookie-authenticated mutations do have a CSRF
  cookie/header check; session cookies are HttpOnly and SameSite Strict, and
  set Secure in production.
- **Guest retention is opt-in.** The README states that resorts have no
  automatic retention schedule by default. Choose and configure a compliant
  default per data category, document legal basis/retention, and test deletion
  and backup-expiry behavior.
- **Some performance work remains unmeasured.** Public pages use raw `<img>`
  elements and fetch website content with `cache: "no-store"`. No load test or
  API/database performance target was run for this review. Measure realistic
  resort traffic, image/LCP behavior, query plans, queue throughput, and
  horizontal scaling before setting capacity.
- **Containers run without an explicit non-root user.** The API, web, and
  worker Dockerfiles do not set `USER`; harden runtime users and filesystem
  permissions. The Compose stack also lacks health checks for the worker and
  does not include the resort-admin, guest-portal, or platform-admin apps.
- **Security automation is limited.** CI runs install, lint, formatting, tests,
  and builds, but no dependency/vulnerability scan, secret scan, SAST,
  container scan, deployment, or staging smoke test is configured.
- **Documentation is not operationally complete.** The README provides setup
  and feature notes, but the repository lacks dedicated deployment/rollback,
  backup/restore, administrator, staff, and troubleshooting runbooks. The
  multi-tenant database document also has older “remaining work” text that
  should be reconciled with current code.

## Test and build results

| Check                                                                          | Result               | Detail                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm build`                                                                   | **PASS**             | All six workspace build projects completed, including API, four web apps, and worker TypeScript.                                                                                                               |
| `pnpm --filter @castouri/api test`                                             | **PASS with skips**  | 30 suites passed; 114 tests passed; 2 database suites and 7 tests skipped.                                                                                                                                     |
| `pnpm --filter @castouri/public-web test --maxWorkers=1 --no-file-parallelism` | **PASS**             | 2 test files, 4 tests passed.                                                                                                                                                                                  |
| `pnpm test`                                                                    | **FAIL in this run** | Vitest could not start fork workers under the parallel workspace run. The public-web tests passed when retried serially; this does not replace a clean CI run.                                                 |
| `pnpm lint`                                                                    | **FAIL**             | 11 ESLint errors across `ai-concierge.controller.ts`, `auth.platform-users.spec.ts`, `booking.controller.ts`, `crm.service.ts`, `platform.service.spec.ts`, `reports.exporter.ts`, and `concierge-widget.tsx`. |
| `pnpm format:check`                                                            | **FAIL**             | `apps/api/src/crm/crm.service.spec.ts` is not formatted.                                                                                                                                                       |
| Worker tests                                                                   | **No coverage**      | The worker test command completed with zero tests.                                                                                                                                                             |
| PostgreSQL integration tests                                                   | **NOT RUN**          | The guest-portal and inventory-sync DB suites require explicit opt-in flags. They were not run against the configured remote database.                                                                         |
| Live provider, load, penetration, backup/restore, and staging tests            | **NOT RUN**          | No provider calls, load generation, penetration testing, disaster-recovery exercise, or staging deployment was performed.                                                                                      |

The inventory-sync PostgreSQL test file contains concurrency/outbox cases, but
its environment-gated tests were not run here. Unit tests and successful builds
do not establish production concurrency, webhook, or integration behavior.

## External dependencies and onboarding

- **Payments:** Stripe, Razorpay, or Cashfree credentials, webhook registration,
  and sandbox-to-production verification per resort. SaaS subscription invoices
  are currently administrator-managed records; payment collection is not
  automatically verified by a SaaS billing provider.
- **OTA:** approved provider/channel-manager access, property authorization,
  specifications, credentials, certification, and provider-approved test
  properties. No production connector is available.
- **Communications:** SMTP delivery configuration; Twilio SMS account; Meta
  WhatsApp Business/API access and approved templates.
- **AI:** OpenAI provider credentials, model availability, usage/cost limits,
  privacy terms, and retention review.
- **Media:** an S3-compatible bucket, access credentials, lifecycle policy, and
  public/private delivery decision.
- **Infrastructure:** PostgreSQL, Redis, HTTPS/DNS/custom-domain termination,
  managed secrets, monitoring, backups, and restore-capable operations.

## Production acceptance gates

Do not mark production-ready until all applicable gates pass in a staging
environment with synthetic data:

1. Resolve payment amount/currency validation and test every supported
   provider's signature, replay, duplicate, mismatch, refund, retry, and
   reconciliation paths.
2. Prove tenant isolation for every service/query using the production-style
   least-privilege database role, including cross-resort authorization tests
   and RLS behavior.
3. Require MFA for platform administrators and verify authorization matrices,
   CSRF, session revocation, and abuse controls.
4. Fix and pass lint, formatting, all tests, and all builds in the CI workflow;
   add meaningful worker tests.
5. Run the gated PostgreSQL concurrency/outbox and guest-portal suites on a
   disposable test database; add booking contention, OTA duplicate/delay/
   cancellation/modification/outage/reconciliation acceptance cases.
6. Complete provider-approved sandbox testing for payments, communications,
   AI, and every OTA advertised as supported.
7. Fix and smoke-test all production Docker images/configuration, externally
   terminated HTTPS, custom domains, least-privilege/non-root containers,
   monitoring/alerts, secret management, and rollback.
8. Demonstrate encrypted backups and a successful restore against an agreed
   RTO/RPO; configure data retention and test privacy deletion.
9. Run a security assessment and load test against the intended deployment,
   record findings, and close all critical/high issues.
10. Publish and rehearse deployment, incident, backup/restore, administrator,
    staff, and troubleshooting runbooks.

**Final status: NOT READY.** The passing build and unit tests are useful
evidence, but the unresolved payment/tenant/security gates, failing quality
checks, missing OTA production integration, and unverified operations prevent
production approval.
