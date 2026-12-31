# Database Entity Relationship Diagram

The diagram shows the multi-tenant foundation entities and their primary
relationships. Tenant-owned entities carry `resort_id`; the resort table itself
uses `id` as its tenant key.

```mermaid
erDiagram
    RESORT ||--o{ RESORT_DOMAIN : has
    RESORT ||--o{ RESORT_STAFF : employs
    RESORT ||--o{ USER_ROLE : grants
    RESORT ||--o{ USER_SESSION : authenticates
    RESORT ||--o{ GUEST : owns
    RESORT ||--o{ ROOM_TYPE : defines
    RESORT ||--o{ ROOM : contains
    RESORT ||--o{ RATE_PLAN : defines
    RESORT ||--o{ ROOM_INVENTORY : tracks
    RESORT ||--o{ BOOKING : receives
    RESORT ||--o{ PAYMENT : processes
    RESORT ||--o{ OTA_CONNECTION : connects
    RESORT ||--o{ AUTOMATION_WORKFLOW : configures
    RESORT ||--o{ HOUSEKEEPING_TASK : schedules
    RESORT ||--o{ MAINTENANCE_TASK : schedules
    RESORT ||--o{ CAMPAIGN : creates
    RESORT ||--o{ SUBSCRIPTION : has

    USER ||--o{ RESORT_STAFF : belongs
    USER ||--o{ USER_ROLE : assigned
    USER ||--o{ USER_SESSION : opens
    ROLE ||--o{ USER_ROLE : assigned
    ROLE ||--o{ ROLE_PERMISSION : grants
    PERMISSION ||--o{ ROLE_PERMISSION : included

    GUEST ||--o| GUEST_PREFERENCE : has
    GUEST ||--o{ GUEST_NOTE : has
    GUEST ||--o{ BOOKING : makes
    GUEST ||--o{ BOOKING_GUEST : appears

    ROOM_TYPE ||--o{ ROOM : contains
    ROOM_TYPE ||--o{ ROOM_AMENITY : has
    ROOM_TYPE ||--o{ RATE_PLAN : prices
    ROOM_TYPE ||--o{ ROOM_INVENTORY : allocates
    ROOM_TYPE ||--o{ BOOKING_ITEM : booked

    RATE_PLAN ||--o{ SEASONAL_RATE : overrides
    BOOKING ||--o{ BOOKING_ITEM : contains
    BOOKING ||--o{ BOOKING_GUEST : includes
    BOOKING ||--o{ PAYMENT : has
    PAYMENT ||--o{ REFUND : refunded

    BOOKING ||--o{ SERVICE_REQUEST : requests
    SERVICE ||--o{ SERVICE_REQUEST : fulfilled
    GUEST ||--o{ ENQUIRY : submits
    GUEST ||--o{ REVIEW : writes
    GUEST ||--o{ NOTIFICATION : receives

    AUTOMATION_WORKFLOW ||--o{ AUTOMATION_LOG : executes
    RESORT ||--o{ AUDIT_LOG : records
    USER ||--o{ AUDIT_LOG : acts

    OTA_CHANNEL ||--o{ OTA_CONNECTION : provider
    OTA_CONNECTION ||--o{ OTA_PROPERTY : maps
    OTA_CONNECTION ||--o{ OTA_ROOM_MAPPING : maps
    OTA_CONNECTION ||--o{ OTA_RATE_MAPPING : maps
    OTA_CONNECTION ||--o{ OTA_RESERVATION : receives
    OTA_CONNECTION ||--o{ OTA_SYNC_LOG : records
    OTA_CONNECTION ||--o{ OTA_ERROR_QUEUE : queues
    OTA_CONNECTION ||--o{ OTA_RATE_SYNC : syncs
    OTA_CONNECTION ||--o{ OTA_INVENTORY_SYNC : syncs
    OTA_CONNECTION ||--o{ OTA_COMMISSION : calculates
    OTA_CONNECTION ||--o{ OTA_RECONCILIATION : reconciles
    OTA_PROPERTY ||--o{ OTA_RESERVATION : receives
    OTA_RESERVATION ||--o{ OTA_RESERVATION_EVENT : records

    ROOM ||--o{ HOUSEKEEPING_TASK : assigned
    ROOM ||--o{ MAINTENANCE_TASK : assigned
    BOOKING ||--o{ HOUSEKEEPING_TASK : creates
    USER ||--o{ HOUSEKEEPING_TASK : assigned
    USER ||--o{ MAINTENANCE_TASK : assigned
    MAINTENANCE_TASK ||--o{ MAINTENANCE_EXPENSE : records
    USER ||--o{ MAINTENANCE_EXPENSE : records
    RESORT ||--o{ PLATFORM_SETTING : configures
```

## Entity inventory

The schema contains the following entities:

1. Resort
2. ResortDomain
3. User
4. Role
5. Permission
6. RolePermission
7. UserRole
8. ResortStaff
9. UserSession
10. Guest
11. GuestPreference
12. GuestNote
13. RoomType
14. Room
15. RoomAmenity
16. RatePlan
17. SeasonalRate
18. RoomInventory
19. Booking
20. BookingItem
21. BookingGuest
22. Payment
23. Refund
24. Coupon
25. Service
26. ServiceRequest
27. Enquiry
28. Review
29. Notification
30. AutomationWorkflow
31. AutomationLog
32. AuditLog
33. OTAChannel
34. OTAConnection
35. OTAProperty
36. OTARoomMapping
37. OTARateMapping
38. OTAReservation
39. OTAReservationEvent
40. OTASyncLog
41. OTAErrorQueue
42. OTARateSync
43. OTAInventorySync
44. OTACommission
45. OTAReconciliation
46. HousekeepingTask
47. MaintenanceTask
48. MaintenanceExpense
49. Campaign
50. Subscription
51. PlatformSetting

`Room.status` controls operational bookability (`available`, `maintenance`, or
`out_of_order`). `Room.housekeeping_status` tracks cleaning readiness separately;
changing housekeeping state must never change room inventory capacity. A
maintenance task changes bookability only when staff explicitly marks it as
blocking the room.

`FoundationHealth` is infrastructure-only and is not tenant-owned.

## Isolation fields

- Tenant-owned entities have a required `resort_id`.
- `resorts.id` is the tenant key for the resort table.
- `audit_logs.resort_id` and `platform_settings.resort_id` are nullable because
  they can represent platform-level records.
- Global entities (`users`, `roles`, `permissions`, `role_permissions`, and
  `ota_channels`) do not carry a resort key.
- `user_roles`, `resort_staff`, and `user_sessions` are tenant-scoped because
  a user can be associated with a specific resort.
