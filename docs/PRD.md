# Product Requirements Document

## 1. Product vision

Castouri ResortOS is a commercial multi-tenant SaaS platform for resorts, hotels,
villas and boutique properties. It combines a branded public website, booking
engine, property operations, guest CRM, communications, analytics, OTA/channel
management and AI-assisted guest service in one platform.

## 2. Target users

- Property owners and executives.
- Resort managers and reception staff.
- Sales, revenue and marketing teams.
- Housekeeping and maintenance teams.
- Guests and prospective guests.
- Platform operators and support staff.

## 3. Product goals

- Give each property an independently branded website and domain.
- Enable direct bookings with reliable inventory and payment handling.
- Isolate every property's data and operational configuration.
- Replace fragmented operational tools with a common workflow.
- Support integrations without making critical operations dependent on external automation.
- Provide auditable, role-based access for staff and platform operators.

## 4. Core functional requirements

### 4.1 Public website and CMS

- Property-branded pages, content, media and SEO metadata.
- Domain and locale configuration.
- CMS publishing workflow with draft, review and published states.
- Public room/category and availability presentation.
- No access to internal operational data.

### 4.2 Booking engine

- Search by dates, occupancy and room category.
- Availability and rate calculation.
- Booking holds and expiry.
- Guest details, special requests and extras.
- Idempotent booking creation.
- Payment authorization/capture behavior defined per payment provider.
- Booking confirmation, modification and cancellation rules.
- Full audit trail and immutable booking status history.

### 4.3 Inventory and rates

- Room categories, physical rooms and inventory calendars.
- Daily rates, packages, restrictions and promotions.
- Manual and automated inventory updates.
- Availability conflict detection.
- Centralized channel distribution.

### 4.4 Resort administration

- Property setup, rooms, rates, bookings, guests and staff.
- Role-based permissions and property-level configuration.
- Operational dashboards and reports.
- Configurable policies and cancellation rules.

### 4.5 Guest CRM

- Guest profiles and stay history.
- Consent and communication preferences.
- Segments and operational notes.
- Privacy requests and retention controls.

### 4.6 Communications

- Transactional email, WhatsApp and SMS workflows.
- Templates, locale and consent-aware delivery.
- Provider adapters and delivery status tracking.
- n8n may invoke approved application APIs after committed domain events.

### 4.7 Guest portal

- Secure booking lookup and authenticated guest access.
- Booking details, invoices and requests.
- Guest-facing modification/cancellation rules.
- No direct access to internal staff tools.

### 4.8 Housekeeping and maintenance

- Room status, tasks, assignments and completion.
- Maintenance requests and escalation.
- Operational audit trail.

### 4.9 Reporting and BI

- Operational, booking, revenue and inventory reports.
- Export and scheduled reports.
- Tenant-scoped data warehouse or reporting projection.
- No cross-resort reporting for property users.

### 4.10 OTA and channel management

- Provider-specific adapters with capability discovery.
- Mapping of room categories, rates and availability.
- Booking import and reconciliation.
- Retry, error and synchronization monitoring.
- No assumption that every OTA supports every operation.

### 4.11 AI guest assistant

- Grounded answers from approved property content and booking information.
- Human handoff and safety controls.
- No payment, booking or inventory mutation without explicit backend policy checks.
- Audit and prompt/injection defenses.

### 4.12 Platform super administration

- Tenant lifecycle, subscriptions and platform-level support.
- Cross-resort access only for explicitly authorized platform roles.
- Emergency access with time-bound approval and audit.

## 5. Non-functional requirements

- Strong tenant isolation and defense in depth.
- Availability, recoverability and auditable critical transactions.
- Responsive, accessible web interfaces.
- Localization and time-zone correctness.
- Configurable retention and privacy controls.
- Observability, rate limiting and abuse protection.
- Horizontal scaling for stateless application services.

## 6. Explicit exclusions for phase 1

- No invented OTA API capabilities.
- No direct n8n mutations of database or payment state.
- No mock payment, booking or channel behavior presented as production functionality.
- No cross-resort feature access.
- No unbounded AI tool execution.

## 7. Success measures

- Zero confirmed cross-tenant data access.
- Correct availability under concurrent booking attempts.
- Idempotent retries produce one booking/payment outcome.
- Operational and audit events are durable.
- Property staff can complete core booking and operational flows.

## 8. Open decisions requiring approval

- First implementation module.
- Payment provider and supported payment methods.
- Initial OTA providers and exact capabilities.
- Supported currencies, locales and tax rules.
- Property domain and certificate ownership model.
- Data residency and retention requirements.
- AI model/provider and data-processing terms.
