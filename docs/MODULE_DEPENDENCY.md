# Module Dependency Diagram

## Dependency rules

- Domain modules depend on shared infrastructure, not other UI applications.
- Booking is the central transaction boundary for booking and inventory changes.
- Payment is invoked by booking through a policy interface.
- Automation consumes committed events and does not mutate core domains.
- Reporting consumes projections and never becomes a system of record.
- OTA adapters call application APIs and cannot bypass domain rules.

```mermaid
flowchart TD
    Shared[Shared Kernel: IDs, errors, pagination, audit]
    Tenant[Tenant / Resort]
    Auth[Authentication / RBAC]
    Identity[Staff and Guest Identity]
    CMS[CMS]
    Inventory[Inventory]
    Rates[Rates]
    Booking[Booking]
    Payment[Payment]
    CRM[CRM]
    Communications[Communications]
    Operations[Housekeeping / Maintenance]
    OTA[OTA / Channel]
    Automation[Automation]
    Reporting[Reporting]
    AI[AI Guest Assistant]

    Shared --> Tenant
    Tenant --> Auth
    Tenant --> Identity
    Auth --> CMS
    Auth --> Inventory
    Auth --> Rates
    Auth --> Booking
    Auth --> CRM
    Auth --> Operations
    Auth --> Reporting

    Identity --> CRM
    Inventory --> Booking
    Rates --> Booking
    Booking --> Payment
    Booking --> CRM
    Booking --> Communications
    Booking --> Operations
    Booking --> Reporting
    Booking --> OTA
    Booking --> Automation

    CMS --> AI
    CRM --> AI
    Booking --> AI
    Communications --> Automation
    OTA --> Automation
    Reporting --> Automation

    Automation -. approved API only .-> Booking
    Automation -. approved API only .-> Communications
```

## Module ownership

- Tenant: property configuration and domain resolution.
- Auth: sessions, roles and permission checks.
- Identity: staff and guest account records.
- CMS: property content and publishing.
- Inventory: physical rooms and availability units.
- Rates: rate plans and effective-dated prices.
- Booking: booking state, holds and cancellation.
- Payment: provider adapters and payment state.
- CRM: guest profiles, consent and communication preferences.
- Operations: housekeeping and maintenance.
- OTA: provider adapters and mapping.
- Automation: workflow configuration and event delivery.
- Reporting: projections and exports.
- AI: grounded guest assistance.
