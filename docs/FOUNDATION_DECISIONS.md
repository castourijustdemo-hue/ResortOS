# Foundation Architecture Decisions

## Monorepo

The repository uses pnpm workspaces. Each application is independently buildable
and may be deployed separately.

## Frontend

Next.js App Router is used for public website, resort administration, guest
portal and platform administration. The public web app has Tailwind CSS and a
basic test. Other apps are intentionally minimal foundation shells.

## Backend

NestJS is the initial application backend. The API uses URI versioning,
OpenAPI, global error handling, correlation IDs and structured Pino logging.

## Database

PostgreSQL is the system of record and Prisma is the ORM. The initial migration
creates only foundation infrastructure:

- `foundation_health`
- `app.set_resort_context(UUID)`
- `app.current_resort_id()`

Tenant-scoped domain tables and RLS policies are deferred until tenant/resort
approval.

## Queue

BullMQ uses Redis. The API owns queue configuration and producer helpers. A
separate worker service consumes the `foundation` queue. Domain jobs are not
implemented.

## Deployment

Docker Compose starts PostgreSQL, Redis, API, worker and public frontend.
Container images use pnpm and Node 24. Production secrets are supplied at
runtime and never baked into images.
