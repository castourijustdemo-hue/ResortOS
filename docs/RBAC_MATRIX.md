# User Roles and Permission Matrix

Roles and permissions are stored in the database. The API resolves permission
codes for each session and rejects protected requests server-side. Resort
assignments are scoped to one resort; platform assignments use a separate
platform role table.

## Platform roles

| Role             | Permissions                                                                 |
| ---------------- | --------------------------------------------------------------------------- |
| Super Admin      | `platform.users.manage`, `platform.roles.manage`, `platform.resorts.manage` |
| Platform Support | `platform.support.read`                                                     |

## Resort roles

| Role                | Permissions                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| Resort Owner        | All resort permissions below                                                                              |
| General Manager     | Resort settings, staff, bookings, guests, payments read, reports, campaigns, housekeeping and maintenance |
| Reservation Manager | Resort and staff read, booking read/manage, guest read                                                    |
| Receptionist        | Resort read, booking read/manage, guest read                                                              |
| Accountant          | Resort and booking read, payments read/refund, reports and financial reports                              |
| Marketing Manager   | Resort read, guest read, reports, campaigns                                                               |
| Housekeeping Staff  | Resort read and housekeeping read/manage                                                                  |
| Maintenance Staff   | Resort read and maintenance read/manage                                                                   |

Resort permission codes: `resort.read`, `resort.manage`, `staff.read`,
`staff.invite`, `staff.manage`, `bookings.read`, `bookings.manage`,
`guests.read`, `guests.manage`, `payments.read`, `payments.refund`,
`reports.read`, `reports.finance`, `campaigns.manage`, `housekeeping.read`,
`housekeeping.manage`, `maintenance.read`, and `maintenance.manage`.

## Guest role

`guest_account` is granted only `guest.self.read`, `guest.self.manage`, and
`bookings.self.read`. Guest endpoints filter by the authenticated user and
resort; they do not accept guest or booking ownership IDs from the caller.

## Authorization rules

- Users must be active and have an active membership for the requested scope.
- Resort staff cannot access another resort, even when they know its ID.
- Guest access requires an active guest profile for the session's resort.
- Platform access requires a separate platform session and active platform role.
- Permission changes take effect immediately because roles are loaded per request.
- Staff role assignment also enforces a role hierarchy to prevent escalation.
- The last active Super Admin cannot be removed.
