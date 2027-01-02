# Castouri ResortOS

Castouri ResortOS is a commercial, multi-tenant hospitality SaaS platform.
The repository includes its foundation, multi-tenant database,
authentication/authorization, a database-backed resort website/CMS, and an
resort administration dashboard with booking, hosted-payment and guest CRM
workflows. Provider-specific OTA synchronization remains in progress.

## Foundation architecture

- Four independent Next.js applications:
  - `apps/public-web`
  - `apps/resort-admin`
  - `apps/guest-portal`
  - `apps/platform-admin`
- NestJS API in `apps/api`.
- BullMQ worker in `services/workers`.
- PostgreSQL and Prisma in `prisma/`.
- Redis-backed queue infrastructure.
- Docker Compose for local infrastructure and application startup.
- OpenAPI documentation at `/api/docs`.
- Versioned API routes under `/api/v1`.
- Health endpoints:
  - `/api/v1/health/live`
  - `/api/v1/health/ready`

The liveness endpoint only confirms that the API process is running. Readiness
checks PostgreSQL and Redis and returns `503` while either dependency is
unavailable. Recurring queue schedulers register asynchronously so a Redis
outage does not prevent the HTTP API from starting.

## Prerequisites

- Node.js 22 or newer
- Corepack with pnpm 10
- Docker with Compose, or local PostgreSQL/Redis services
- PostgreSQL 18 is recommended for local development

## First-time setup

1. Enable pnpm:

   ```powershell
   corepack enable
   corepack prepare pnpm@10.28.1 --activate
   ```

2. Install dependencies:

   ```powershell
   pnpm install
   ```

3. Create a local environment file:

   ```powershell
   Copy-Item .env.example .env
   Copy-Item apps/api/.env.example apps/api/.env
   ```

4. Fill required values in both environment files, especially `DATABASE_URL`,
   `SESSION_SECRET` and `SEED_PASSWORD`. Set `PAYMENT_ENCRYPTION_KEY` to a
   randomly generated value of at least 32 characters before configuring
   payment gateways. Keep the API URL in sync with the root Compose settings.
   Never commit populated `.env` files.

5. Generate Prisma and apply migrations:

   ```powershell
   pnpm db:generate
   pnpm db:deploy
   ```

6. Start PostgreSQL and Redis. With Docker:

   ```powershell
   pnpm docker:up
   ```

   Or start local PostgreSQL and Redis services and set `DATABASE_URL` and
   `REDIS_URL` in `.env`.

7. Start development applications:

   ```powershell
   pnpm dev
   ```

The public frontend runs at `http://localhost:3000`. The API runs at
`http://localhost:3001/api/v1`, and OpenAPI is at
`http://localhost:3001/api/docs`.

## Resort website and CMS

The public website resolves published content from the database using a verified
resort domain. For local development, copy
`apps/public-web/.env.example` to `apps/public-web/.env.local`, set `RESORT_SLUG`
to the selected resort (for example `castouri-resort-a`), and restart the public
website. Local pages use the configured resort without a slug in the URL, for
example `http://localhost:3000/about`. In production, the API resolves the
resort from its verified domain; URL slugs are not accepted as a tenant selector.

Sign in to the resort administration app and select **Website Studio** to edit
resort pages, language variants, navigation, branding, SEO settings and media.
Changes remain drafts until published; edits can be previewed before publishing.
The available presentation templates are Coastal Editorial, Garden Retreat and
Modern Minimal. Home pages provide controls for homepage section visibility and
copy; homepage cards are populated from published room, activity, package,
facility, dining, wellness, offer and review pages. Review pages include
editable ratings and guest attributions. Page content is edited with ordered
content and gallery blocks.
The public homepage renders the published sections and its ordered CMS content
and gallery blocks. CMS blocks appear between facilities and offers.
Only published room pages appear as accommodation cards; the admin-configured
empty-state message is shown when none are published. The availability form
opens the booking flow with selected dates, guest counts and room count.

Media upload requires an S3-compatible bucket. Configure `S3_ENDPOINT`,
`S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and
`S3_PUBLIC_BASE_URL` in the API environment. Without these values, CMS editing
and publishing work, but uploads report that storage is not configured.
Never commit populated environment files.

The resort administration app runs on `http://localhost:3002` with
`pnpm dev:admin`. Sign in with an account attached to an active resort
membership; the API binds the session to that resort. If an account belongs to
multiple resorts, select one of its memberships during sign-in. Role
permissions control which operations sections are visible. Dashboard metrics
use the resort timezone and persisted bookings, room inventory, payments,
refunds and source attribution. The
`bookings.source` column defaults existing and new rows to `direct`; future
booking and OTA integrations must set this field to a verified source.

The finance section supports resort-specific Stripe, Razorpay and Cashfree
hosted checkout configuration, webhook URLs, manual payments, provider refunds,
reconciliation and printable receipts. Provider credentials and signing
secrets are encrypted at rest; card numbers and CVV are never handled by the
application. Configure sandbox credentials and the matching webhook signing
secret in **Payments & refunds**, register the displayed webhook URL with the
provider, then enable that provider. Online payments and refunds are considered
settled only after a verified provider webhook or server-side reconciliation.
Manual payment and refund actions require their respective staff permissions.

## Booking engine

The public booking flow is available at `/booking`. It resolves resort tenants
from the supplied local-development slug or a verified custom domain, and the
API recalculates prices before creating any inventory hold. The versioned API
provides availability, quote, hold, release and reservation-completion routes
under `/api/v1/booking`. Hold and completion requests require an
`Idempotency-Key`; active holds reserve inventory transactionally and are
released by the booking queue when they expire.

Resort staff with booking-management permission can create manual reservations
from **Reservations**. Rate plans, seasonal prices, weekend rates, taxes,
child-age rules, hold duration and cancellation policies are managed in the
administration app. Guests can use a configured hosted provider after
reservation; a provider redirect alone never confirms a payment or booking.

## Guest CRM

The resort administration app's **Guests** section provides tenant-scoped guest
profiles, booking and net-spend history, preference and consent records, VIP
management, duplicate matching and audited profile merges. Guest segments cover
first-time, returning, family, couple, corporate, high-value, inactive,
international and VIP guests. High-value spending thresholds, inactivity
windows and the resort country are configurable by authorized managers.

Website enquiries are saved as CRM leads and rate-limited at the API. Guests
with accounts can export their own profile and submit an access or deletion
request from the guest portal. Staff review requests; completing a deletion
request anonymizes profile/contact data while preserving booking and financial
records. A resort has no automatic retention schedule by default. Authorized
managers can configure profile, enquiry and communication retention periods;
the CRM queue then redacts eligible personal content daily.

Guest identities are associated with normalized OTA reservation records when
an OTA adapter or authorized operator supplies the guest link. This repository
does not yet implement provider-specific OTA reservation ingestion; no
provider payload format or API capability is assumed.

## AI concierge

The public resort website can show an AI concierge when it is enabled for the
resolved resort. The current live adapter uses the OpenAI Responses API and
server-side function tools. No provider key is required to boot the application;
before configuring a resort, set `AI_CREDENTIALS_ENCRYPTION_KEY` in
`apps/api/.env` to a random value of at least 32 characters. Keep this key
stable for decrypting stored credentials. Never put a provider API key in a
committed file: an authorized resort manager enters it under **AI concierge**,
where it is encrypted at rest and never returned by the API.

Apply migration `0016_ai_concierge` and regenerate Prisma after pulling these
changes:

```powershell
pnpm db:generate
pnpm db:deploy
```

In the resort dashboard, configure the provider model, provider key, supported
languages, custom resort guidance, consent text, retention period and reception
contact. Add custom knowledge entries for property facts, FAQs, travel
information and other resort-specific details. Published CMS content, active
room categories and amenities, live availability, server-calculated prices,
and published offers/packages are also available to the assistant. It uses
only configured provider calls and these resort-scoped sources; it has no web
search or fabricated fallback data.

Guest consent is required before a conversation is created. Conversation
tokens are random bearer secrets; the database stores only their hashes.
Guests can delete their conversation from the widget, authorized managers can
delete retained conversations, and a background cleanup removes conversations
after the configured 1–365 day retention period. Retention cleanup runs hourly.
Escalation creates a reception-queue item visible in the dashboard; if a
WhatsApp, email or phone contact is configured, the guest can open that
communication channel from the handoff link. The guest must complete the
external handoff themselves.

Booking tools call the existing booking service. Checkout creates only an
expiring inventory hold and links to the normal secure booking page; guests
must submit their details and use the configured payment flow there. The AI
cannot create a confirmed reservation, inspect guest records or verify payment
status. Estimated cost is calculated from token usage and the per-million-token
rates entered by the resort; it is not provider invoice data. The available
versioned APIs are under `/api/v1/ai-concierge` and
`/api/v1/resort-operations/ai-concierge`; resort staff use `ai.read` and
`ai.manage` permissions.

## OTA channel manager foundation

The versioned API exposes a provider-independent OTA connector contract in
`apps/api/src/ota/ota-connector.ts`, an empty production connector registry,
resort-scoped setup requests and mappings, sync-attempt history, and an
administration screen under **OTA channels**. The foundation includes
Booking.com, MakeMyTrip, Goibibo, Agoda, Expedia and Airbnb in the channel
catalog. It does **not** contain a live provider adapter, provider credentials,
webhook endpoint or simulated production data. Booking.com test credentials can
be stored encrypted per resort and used only for the explicitly enabled,
read-only test-property verification flow.

Connection requests are saved as `awaiting_partner_access`. Property, room and
rate identifiers entered by resort staff are explicitly marked
`unverified`; ResortOS does not check them against an OTA. A manual sync request
is idempotently logged as `unavailable` and returns an error explaining that no
sync API request was made. The test-property verification endpoint is separate
from manual sync. Do not treat test verification as a connected production
channel, imported reservation, or synchronized inventory.

The API routes are under `/api/v1/ota`:

- `GET /channels`, `GET /connections`, `POST /connections`,
  `PATCH /connections/:connectionId`
- `POST /connections/:connectionId/credentials`,
  `POST /connections/:connectionId/test`
- `GET /connections/:connectionId/mapping-options`,
  `POST /connections/:connectionId/properties`,
  `POST /connections/:connectionId/room-mappings`,
  `POST /connections/:connectionId/rate-mappings`
- `DELETE /room-mappings/:mappingId`, `DELETE /rate-mappings/:mappingId`
- `GET /connections/:connectionId/activity`,
  `POST /connections/:connectionId/sync/:syncType`

Resort staff access is permission-controlled with `ota.read`, `ota.manage` and
`ota.sync`; all database queries are scoped to the current resort. External
credentials are encrypted per resort connection using
`OTA_CREDENTIALS_ENCRYPTION_KEY` and are never returned by the API. Booking.com
test machine-account credentials can be saved through **OTA channels**; set
`BOOKING_COM_TEST_CONNECTION_ENABLED=true` to allow a read-only test that obtains
a short-lived token and checks the linked test property. Enter only approved
test credentials and a test property. This check does not activate a live
connection or synchronize reservations, inventory, rates, or restrictions.
No production sync adapter is registered. MMT/Goibibo credentials and API
behavior remain unverified. Any future adapter must implement the shared
interface and must not put provider-specific protocol logic in the booking
engine.

### Provider access and onboarding

Provider documentation was checked on 2026-12-19. Access is conditional; these
links do not imply that ResortOS is an approved connectivity partner:

- [Booking.com Connectivity APIs](https://developers.booking.com/connectivity/docs/)
  are for Connectivity Partners and require partner onboarding.
- [Agoda Supply partner onboarding](https://developer.agoda.com/supply/docs/how-to-become-a-partner)
  requires submitting its new-partner questionnaire and review.
- [Expedia Group Connectivity Hub](https://developers.expediagroup.com/supply/lodging)
  and its [Certified Technology Partners Program](https://technologypartners.expediagroup.com/)
  require the appropriate partner access and documentation.
- [Airbnb software partners](https://www.airbnb.com/software-partners) are
  subject to Airbnb's software partner program; no direct API integration is
  enabled here.
- No official public connectivity API documentation for MakeMyTrip or Goibibo
  was verified during this work. Contact their partner teams for eligibility,
  authorized API documentation and property authorization before implementation.

Before any live connector is enabled, obtain documented channel-manager
eligibility, property-owner authorization, current official API specifications,
approved test properties/credentials, security and data-processing terms, and
provider acceptance tests. Build the adapter from those documents, validate
mapping and reservation lifecycle semantics, then run reconciliation and
overbooking tests in the provider's approved test environment. Test-only
adapters belong in automated tests; they must never be registered in production.
See [OTA production integration readiness](docs/OTA_PRODUCTION_INTEGRATION_READINESS.md)
for the verified Booking.com capabilities, MMT/Goibibo unknowns, credential-check
status and onboarding gate.

## Guest communications

The resort administration app's **Communications** section supports
resort-specific SMTP email, Twilio SMS and Meta WhatsApp Cloud API settings.
Provider credentials are encrypted with `COMMUNICATION_ENCRYPTION_KEY`; sender
addresses and sender IDs are stored per resort. Do not put provider credentials
in source control or send them through chat. SMTP TLS certificate validation
uses Node's default and system CA stores, so locally trusted SMTP certificates
work without disabling certificate verification.

Configure `COMMUNICATION_PUBLIC_API_URL` as the API origin (HTTPS in production)
so email unsubscribe links and signed Twilio status callbacks can reach the API.
Set `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN` for Meta webhook
verification, and register `/api/v1/communications/webhooks/meta` with the
Meta application. Twilio status and inbound-message webhooks are signed and
validated against each resort's Twilio auth token.

Create localized templates for `booking_confirmation`,
`payment_confirmation`, `booking_reminder`, `pre_arrival`,
`checkin_information`, `checkout_reminder`, `cancellation_confirmation`,
`booking_status_update` and `feedback_request`. The `booking_modification`
template can also be sent manually. The communications queue scans booking
and payment changes and upcoming stay dates every minute. WhatsApp sends only
templates marked approved with the matching Meta template name; the approval
state must reflect the actual Meta status. Marketing messages require a
channel-specific, current consent. Email includes one-click unsubscribe; SMS
and WhatsApp STOP messages revoke channel consent.

`sent` means the provider accepted the request, not that the guest received it.
Twilio and Meta delivery webhooks advance messages to delivered or failed;
plain SMTP cannot confirm final inbox delivery. Twilio's international reach
varies by destination country, sender registration and local regulations, so
verify provider coverage and compliance for each target before enabling a
country.

## Reports and business intelligence

The resort admin **Reports** section reads current resort-scoped booking,
payment, refund, OTA commission/intake, room inventory, guest, campaign,
housekeeping, maintenance and service-request records from PostgreSQL. The
versioned API is `GET /api/v1/reports`; `GET /api/v1/reports/export` supports
`format=csv`, `format=xlsx` and `format=pdf`. Date ranges use the resort time
zone and are limited to 366 days. Resort scope is taken from the authenticated
staff session; a request cannot select another tenant. `roomTypeId` and
`channel` filters are optional.

Financial reports require `reports.finance`; staff-level task names require
`staff.read`. Gross booking value is based on booking creation and includes
reservations later cancelled. Collections and refunds use successful
transactions' paid/processed timestamps. Outstanding balances are current
balances on non-cancelled bookings created in the selected period. Recognized
lodging revenue is room-item subtotal allocated by stay night only for
checked-out bookings; taxes are excluded. Net revenue is recognized lodging
revenue less processed refunds and recorded OTA commissions. Amounts retain
their source currency; the chart uses the resort currency.

Occupancy is calculated from persisted room-inventory snapshots; dates without
snapshots are reported as untracked, not as zero occupancy. Monthly occupancy
is the seasonal view until a resort-specific season calendar exists. Incoming
OTA reservation records are shown separately from resort bookings because the
current OTA intake schema does not link them to confirmed bookings. Website
session conversion and campaign delivery/engagement attribution are not
recorded, so those figures are explicitly marked unavailable rather than
estimated. No reporting migration is needed; exports use ExcelJS and PDFKit.

## Super Admin and SaaS subscriptions

The platform administration app runs at `http://localhost:3004` with
`pnpm dev:platform`. It uses the separate `platform` session scope and
permissions; platform endpoints reject resort-scoped sessions. The dashboard
manages resort provisioning and suspension, custom domains, website themes and
branding, platform users and roles, subscription plans and terms, invoices,
usage, audit logs, platform settings and system health.

Apply migration `0017_saas_commercialization` and regenerate Prisma after
pulling these changes:

```powershell
pnpm db:generate
pnpm db:deploy
```

Starter includes Website, CMS and Enquiries; Professional adds Booking, CRM,
Payments, Guest Automation and Reports; Enterprise adds OTA Channel Management,
Advanced Operations, AI Concierge, Multi-property and Advanced Analytics.
Plan prices, module prices, usage limits and trial days are configurable in
**Plans**. Prices are intentionally unset for commercial plans until an
administrator configures them. Trials use the plan's configured duration.
Module overrides can enable or disable plan features per resort. Premium API
routes and public booking/AI flows check the authenticated tenant's current
subscription entitlements.

Monthly and annual subscriptions record a billing period. At period expiry,
resort staff sessions and gated features are denied until the subscription is
renewed. Issue a renewal invoice from **Subscriptions**; recording it as paid
requires an administrator-entered reference and updates the subscription
period. This is an internal billing ledger only: no platform payment gateway,
automatic collection, proration, tax calculation, invoice PDF or provider
verification is implemented. Marking an invoice paid does not verify funds.
Platform analytics normalize annual subscription amounts to monthly and keep
currencies separate. AI costs are recorded estimates; automation and OTA usage
counts come from persisted application records.

Each resort's own administrators can read only their resort-scoped subscription
and invoice history at `GET /api/v1/resort-operations/subscription`. Platform
subscription operations require platform permissions. Custom-domain activation
is an administrative verification state; DNS and TLS checks are not automated.

## Development commands

```powershell
pnpm dev                  # API and public frontend
pnpm dev:api              # API only
pnpm dev:web              # Public frontend only
pnpm dev:admin            # Resort administration frontend
pnpm dev:guest            # Guest portal frontend
pnpm dev:platform         # Platform administration frontend
pnpm dev:worker           # BullMQ worker

pnpm build                # Build all workspaces
pnpm test                 # Run automated tests
pnpm lint                 # ESLint
pnpm format               # Prettier write
pnpm format:check         # Prettier check

pnpm db:generate          # Generate Prisma Client
pnpm db:migrate           # Create/apply development migration
pnpm db:deploy            # Apply committed migrations
pnpm db:reset             # Reset local database
pnpm db:studio            # Open Prisma Studio
pnpm db:seed              # Seed two independent development resorts
pnpm --filter @castouri/api test:e2e # Run API tenant/authorization tests
```

## Vercel deployments

This repository is a pnpm monorepo, not one deployable Node.js application.
Deploy each Next.js frontend as a separate Vercel project using the matching
**Root Directory**:

| Vercel project          | Root Directory        |
| ----------------------- | --------------------- |
| Public storefront       | `apps/public-web`     |
| Resort administration   | `apps/resort-admin`   |
| Platform administration | `apps/platform-admin` |
| Guest portal            | `apps/guest-portal`   |

Use the Next.js framework preset and its detected build settings for each
frontend. Do not deploy the repository root as a generic Node.js project; that
causes Vercel to search for an entrypoint at the wrong level. Leave Build
Command and Output Directory overrides disabled so Vercel builds only the
selected Next.js project. The root `pnpm build` script builds every workspace
and must not be used as a single Vercel project's build command. See Vercel's
[monorepo deployment guide](https://vercel.com/docs/monorepos).

The Resort Admin frontend sends production API requests through its same-origin
`/api` rewrite to avoid cross-site session-cookie restrictions between default
Vercel domains. It targets `https://resort-os-one.vercel.app/api` by default;
set `API_PROXY_TARGET` in that Vercel project if the API deployment URL changes.
Other frontend projects should set `NEXT_PUBLIC_API_URL` to the deployed API
base ending in `/api` (the frontends append `/v1`). The public website can also
use `INTERNAL_API_URL` for its server-side content request. `CORS_ORIGINS`
still controls direct browser access to the API. Verify the backend at
`/api/v1/health/live`.

The NestJS API and BullMQ worker are separate services with database and Redis
dependencies; deploy them separately on infrastructure that supports their
runtime requirements, or adapt them explicitly for serverless deployment.

## Environment templates

- `.env.example`: local development defaults and required keys.
- `apps/api/.env.example`: API, SMTP, encryption and communication webhook configuration.
- `infrastructure/environments/development.env.example`
- `infrastructure/environments/staging.env.example`
- `infrastructure/environments/production.env.example`

All templates contain empty secret values. Populate them through the target
environment's secret manager or deployment process.

## Database verification

After setting `DATABASE_URL`, verify the connection and migration state:

```powershell
pnpm db:deploy
pnpm --filter @castouri/api exec prisma migrate status --schema ../../prisma/schema.prisma
```

Committed migrations create the foundation, authentication, website, booking,
payments and guest CRM tables, including tenant-scoped indexes and relations.

## Docker

Docker Compose requires values in `.env` for PostgreSQL, Redis and session
configuration:

```powershell
Copy-Item .env.example .env
# Populate required values
pnpm docker:up
pnpm docker:logs
pnpm docker:down
```

The Compose stack starts PostgreSQL, Redis, API, worker and public frontend.
The API and Redis containers perform health checks.

## Security boundaries

- No credentials are committed.
- `.env` and environment-specific secret files are ignored.
- API logs redact authorization, cookie and API-key headers.
- The API uses a correlation ID for every request.
- Critical domain operations are not delegated to n8n.
- Authentication uses server-side opaque sessions, HttpOnly cookies, CSRF
  double-submit checks, scoped platform/resort/guest access, rate limiting,
  scrypt password hashes, and database-backed role permissions.
- SMTP is required for password reset, verification and staff invitations.
  MFA additionally requires `MFA_ENCRYPTION_KEY`.
- Guest CRM retention is disabled until configured by an authorized manager.
- Provider-specific OTA reservation ingestion and synchronization remain
  unimplemented; CRM linking is ready for normalized reservation records.

## Remaining tasks

- Implement provider-specific OTA reservation ingestion and synchronization.
- Add email delivery and MFA secrets to deployment secret management.
- Add real database-backed readiness checks to production monitoring.
- Add production secret-manager integration.
- Add deployment infrastructure and observability dashboards.
