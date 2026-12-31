# Castouri ResortOS - Initial Architecture and Product Documents

This documentation set defines the proposed product before implementation begins.

## Documents

1. [Product Requirements Document](PRD.md)
2. [Software Requirements Specification](SRS.md)
3. [System Architecture](SYSTEM_ARCHITECTURE.md)
4. [Module Dependency Diagram](MODULE_DEPENDENCY.md)
5. [Database Entity Relationship Diagram](DATABASE_ERD.md)
6. [API Module Plan](API_MODULE_PLAN.md)
7. [User Roles and Permission Matrix](RBAC_MATRIX.md)
8. [Development Roadmap](ROADMAP.md)
9. [Security and Testing Strategy](SECURITY_TESTING.md)
10. [Project Folder Structure](PROJECT_STRUCTURE.md)
11. [Multi-Tenant Database Foundation](MULTI_TENANT_DATABASE.md)
12. [Database ERD](DATABASE_ERD.md)

## Initial decisions

- Backend: NestJS with TypeScript.
- ORM: Prisma.
- Database: PostgreSQL.
- Frontend: Next.js App Router, React and TypeScript.
- UI: Tailwind CSS plus a shared component package.
- Authentication: server-side sessions with secure cookies.
- Background jobs: Redis plus a queue framework.
- Automation: n8n for opt-in workflow automation, never for critical booking or payment decisions.
- Object storage: S3-compatible storage.
- API contract: OpenAPI generated from backend schemas.

## Scope boundary

These documents are a design baseline, not implementation. No production module is
approved yet. The next step is stakeholder approval, followed by a first module
implementation agreed in the roadmap.
