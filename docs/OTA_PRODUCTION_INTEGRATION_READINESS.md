# OTA Production Integration Readiness

**Status:** Blocked pending approved partner access, provider specifications, and sandbox credentials  
**Reviewed:** 2026-12-19

The application now supports saving Booking.com test machine-account credentials
encrypted per resort connection and, when explicitly enabled, performing a
read-only token/property verification against an approved test property. This is
not a reservation, rate, or inventory integration.

## Executive summary

No production OTA connector is implemented or enabled. The provider-independent foundation now includes a transactional inventory outbox, a scheduled dispatcher with bounded exponential retry, and a tenant-scoped synchronization dashboard. The registry remains empty, so outbound events are blocked and surfaced without contacting an OTA. The outbox migration must be applied to the intended database before this foundation can run.

Booking.com publishes Connectivity API documentation for Connectivity Partners. Its documented reservation, availability/rate, connection-management, and optional payment capabilities are technically relevant, but access, property authorization, certification, and credentials have not been verified for Castouri ResortOS.

No official MakeMyTrip/Goibibo connectivity specification, approved channel-manager route, or test credentials were verified. No MMT/Goibibo API behavior or endpoint is assumed in this report.

## Credential and access check

- The repository root `.env` file is absent.
- `apps/api/.env` now has `OTA_CREDENTIALS_ENCRYPTION_KEY` (blank until configured) and `BOOKING_COM_TEST_CONNECTION_ENABLED=false`. Booking.com client credentials are per-resort connection settings, not shared environment variables, to avoid cross-tenant credentials.
- A prior attempt to query encrypted OTA connection credentials stored in PostgreSQL failed during Prisma client initialization. Database-stored credentials therefore remain **unverified**; this is not evidence that none exist.
- No Booking.com Connectivity Partner status, machine account, approved test property, MMT/Goibibo access, or selected channel manager has been verified.
- No provider credentials have been provided for configuration. Test verification is disabled by default.

Do not paste provider secrets into chat or commit them. Configure approved credentials through the project's secret management and encryption mechanisms only after the integration path is authorized.

## Booking.com capabilities verified in official documentation

| Area                                    | Documented capability                                                                                                                                                                                                                                                                                              | ResortOS status / qualification                                                                                                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and test-property check  | Token-based authentication exchanges machine-account Client ID/Client Secret for a short-lived JWT. A read-only rooms request can verify access to a property.                                                                                                                                                     | The API can save test credentials encrypted per resort and run this check when `BOOKING_COM_TEST_CONNECTION_ENABLED=true`. No credentials or approved test property have been supplied; the check is disabled by default. This is not a production connector. |
| Partner access and property connections | Connectivity APIs are partner-facing. Connections are managed at property level, connection types are permissioned, and the provider's machine account must be linked to the property to see its requests/connections.                                                                                             | Partner status and property authorization are unverified. The test check does not create or activate a connection.                                                                                                                                            |
| Reservations inbound                    | The Reservations API supports new, modified, and cancelled reservation messages. The reservation flow has acknowledgement and retrieval-specific behavior; for example, OTA XML has acknowledgements while B.XML retrieval does not.                                                                               | No production polling, reservation importer, idempotent booking creation, or acknowledgement flow exists.                                                                                                                                                     |
| Reservation recovery                    | A Reservation Recovery API can help retrieve missed reservation events, but is disabled by default and requires Connectivity Support to enable.                                                                                                                                                                    | Not implemented or enabled.                                                                                                                                                                                                                                   |
| Availability and inventory outbound     | Booking.com ARI documentation includes availability/inventory updates and closure/stop-sell controls.                                                                                                                                                                                                              | The provider-independent outbox, fresh central availability snapshots, retry tracking, and dashboard are implemented. No ARI connector or outbound provider call is enabled.                                                                                  |
| Rates and restrictions outbound         | ARI documentation covers rate updates and restrictions including minimum/maximum length of stay.                                                                                                                                                                                                                   | No rate or restriction synchronization is implemented.                                                                                                                                                                                                        |
| Payments and collection data            | A separate Payments API provides payout/payment details and, depending on payment arrangement and enabled features, estimated guest collection information. Guest card details are restricted to the Payments API, require feature enablement after testing, and carry additional security/compliance obligations. | No payment-data adapter exists. Payment/collection fields and operations are not confirmed for any Castouri property. ResortOS must not ingest card data without a separately approved security and compliance design.                                        |
| Certification and go-live               | Booking.com lists going-live requirements for applicable integrations; reservations and rates/availability capabilities have certification requirements, with requirements varying by API/features and pricing model.                                                                                              | Certification and production authorization are unverified.                                                                                                                                                                                                    |

### Official Booking.com sources

- [Connectivity API documentation](https://developers.booking.com/connectivity/docs/)
- [Connections overview](https://developers.booking.com/connectivity/docs/connections-api/connections-overview)
- [Managing connections](https://developers.booking.com/connectivity/docs/connections-api/managing-connections-api)
- [Token-based authentication](https://developers.booking.com/connectivity/docs/token-based-authentication)
- [Reservations API overview](https://developers.booking.com/connectivity/docs/reservations-api/reservations-overview)
- [Retrieving new reservations](https://developers.booking.com/connectivity/docs/reservations-api/retrieving-new-reservations-ota)
- [Acknowledging new reservations](https://developers.booking.com/connectivity/docs/reservations-api/acknowledging-new-reservations-ota)
- [ARI documentation](https://developers.booking.com/connectivity/docs/ari)
- [OTA_HotelAvailNotif](https://developers.booking.com/connectivity/docs/ota-hotelavailnotif)
- [OTA_HotelRateAmountNotif](https://developers.booking.com/connectivity/docs/ota-rateamountnotif)
- [Reservation recovery overview](https://developers.booking.com/connectivity/docs/reservations-flow-control-api/reservations-recovery-overview)
- [Payments API overview](https://developers.booking.com/connectivity/docs/payments-api/understanding-the-payments-api)
- [Going live](https://developers.booking.com/connectivity/docs/going_live)

The documents establish API capabilities, not Castouri's eligibility, property consent, enabled features, certification, or access to a test or production environment.

## MakeMyTrip / Goibibo status

No official public connectivity documentation or approved channel-manager specification was verified for MakeMyTrip/Goibibo. Therefore the following remain unknown and must not be implemented based on assumptions:

- Authentication, endpoints, payload schemas, and rate limits.
- Reservation creation, modification, cancellation, and acknowledgement behavior.
- Availability, rate, minimum/maximum stay, stop-sell, and inventory update support.
- Payment/collection fields and reconciliation semantics.
- Partner eligibility, property onboarding, certification, sandbox access, and production credentials.

Obtain current specifications directly from the provider or from a selected, approved channel manager authorized to connect the relevant properties.

## Unsupported and unverified operations

The following are not available as live functionality in this repository:

- Booking.com production authentication/property connection or MakeMyTrip/Goibibo integration.
- Reservation ingestion, deduplication against provider event identifiers, modification, cancellation, and recovery.
- Live availability/inventory, rates, minimum/maximum stay, stop-sell, and other restriction pushes. The outbox currently blocks events when no provider connector is registered.
- Provider acknowledgements, permanent-failure alerts, and provider reconciliation. Outbox retry and failure records only cover the application-side outbound dispatcher.
- Payment/collection import and financial reconciliation from either channel.
- Provider-specific mapping verification, synchronization status, or production error reporting.

The shared OTA contract and local setup/mapping/activity UI do not imply any of these live capabilities.

The outbox stores source mutations in the same PostgreSQL transaction, claims work with `FOR UPDATE SKIP LOCKED`, recovers stale processing leases, and retries transient failures with bounded exponential backoff. It recalculates current central availability before dispatch so delayed events do not intentionally push stale counts. The dashboard reports central inventory, pending/failed/blocked outbox updates, latest sync attempts, and reconciliation records. Channel availability is deliberately reported as **unknown** until a provider connector can retrieve or confirm it. All migrations and PostgreSQL integration checks for transactional outbox writes, per-connection worker serialization, stale-lease recovery, and competing holds for the final room passed against a disposable local PostgreSQL cluster. This does not verify production OTA behavior or remove the provider onboarding gate.

## Required onboarding before implementation

For each provider or selected channel manager, obtain and verify:

1. The authorized integration route: direct partner access or a named approved channel manager.
2. Current official API specifications and permitted operations for that route.
3. Written partner eligibility and property-owner authorization for each resort.
4. Approved test properties, sandbox credentials, and certification/test requirements.
5. Supported identifiers and mapping rules for properties, rooms, and rate plans.
6. Reservation event delivery, acknowledgement, idempotency, retry, and recovery semantics.
7. Supported ARI operations, restrictions, batching, rate limits, and reconciliation behavior.
8. Payment/collection data scope and any applicable PCI, privacy, or contractual obligations.
9. Production approval, credentials, operational contacts, and provider escalation process.

Do not enable production synchronization until the integration has passed provider-approved tests and required certification/authorization is complete.

## Implementation gate

Once the approved route and test access are confirmed, implement the adapter behind the existing provider-independent connector contract. Keep provider protocol logic outside the booking engine. Add tenant-scoped credential storage, idempotent reservation ingestion, transactional inventory updates, bounded retries, sync audit records, reconciliation, and tests for inbound reservation changes and outbound ARI updates. Keep production registration disabled until explicit go-live approval.
