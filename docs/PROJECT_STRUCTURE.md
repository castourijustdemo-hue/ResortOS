# Project Folder Structure

The initial repository uses a monorepo with independently buildable packages.

```text
castouri-resortos/
├── apps/
│   ├── public-web/                 # Public website and booking UI
│   ├── resort-admin/               # Resort staff application
│   ├── guest-portal/               # Guest self-service
│   ├── platform-admin/             # Platform super administration
│   └── api/                        # NestJS application
├── packages/
│   ├── ui/                         # Shared components and Tailwind preset
│   ├── api-client/                 # Generated typed API client
│   ├── auth/                       # Shared auth contracts
│   ├── config/                     # Shared lint, TS and build config
│   └── shared/                     # IDs, errors, pagination, utilities
├── services/
│   ├── workers/                    # Queue consumers
│   └── ota-adapters/               # Provider-specific adapter package
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed/
├── docs/
│   ├── README.md
│   ├── PRD.md
│   ├── SRS.md
│   ├── SYSTEM_ARCHITECTURE.md
│   ├── MODULE_DEPENDENCY.md
│   ├── DATABASE_ERD.md
│   ├── API_MODULE_PLAN.md
│   ├── RBAC_MATRIX.md
│   ├── ROADMAP.md
│   ├── SECURITY_TESTING.md
│   └── PROJECT_STRUCTURE.md
├── infrastructure/
│   ├── docker/
│   ├── terraform/
│   └── environments/
├── scripts/
├── .github/
│   └── workflows/
├── docker-compose.yml
├── package.json
├── pnpm-workspace.yaml
└── README.md
```

## NestJS module layout

```text
apps/api/src/
├── main.ts
├── app.module.ts
├── common/
│   ├── audit/
│   ├── database/
│   ├── errors/
│   ├── health/
│   └── request-context/
├── modules/
│   ├── tenant/
│   ├── auth/
│   ├── identity/
│   ├── cms/
│   ├── inventory/
│   ├── rates/
│   ├── booking/
│   ├── payment/
│   ├── crm/
│   ├── operations/
│   ├── reporting/
│   ├── automation/
│   └── ai/
└── test/
```

Each module contains its controller, service, domain policy, repository and
DTO/schema definitions. Cross-module calls use interfaces or application
services, not direct database access to another module.

## Folder rules

- UI applications cannot import server-only modules.
- Domain modules cannot import another module's Prisma repository.
- Provider adapters remain isolated behind capability interfaces.
- Tests live beside the module or in a dedicated integration test area.
- Infrastructure changes are reviewed separately from application changes.
