import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AuthModule } from "../src/auth/auth.module";
import { DatabaseModule } from "../src/common/database/database.module";
import { PrismaService } from "../src/common/database/prisma.service";
import { TenantModule } from "../src/tenant/tenant.module";

jest.setTimeout(240_000);

const resortA = "11111111-1111-4111-8111-111111111111";
const resortB = "22222222-2222-4222-8222-222222222222";

describe("Authentication role authorization", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const password = process.env.SEED_PASSWORD;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, TenantModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: "1",
    });
    await app.init();
    prisma = app.get(PrismaService);
    if (!password) throw new Error("SEED_PASSWORD is required for auth e2e tests");
  });

  afterAll(async () => {
    await app.close();
  });

  async function signIn(
    email: string,
    scope: "platform" | "resort" | "guest" = "resort",
    resortId?: string,
  ) {
    const agent = request.agent(app.getHttpServer());
    const response = await agent
      .post("/api/v1/auth/login")
      .send({
        email,
        password,
        scope,
        ...(resortId ? { resort_id: resortId } : {}),
      })
      .expect(200);
    const setCookies = response.headers["set-cookie"];
    const csrfCookie = (Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [])
      .find((cookie: string) => cookie.startsWith("castouri_csrf="))
      ?.split(";")[0]
      ?.slice("castouri_csrf=".length);
    if (!csrfCookie) throw new Error("Login response did not set a CSRF cookie");
    return { agent, csrfCookie };
  }

  it("applies positive and negative resort permissions for every resort role", async () => {
    const cases = [
      ["resort-a-admin@example.test", true],
      ["general_manager@example.test", true],
      ["reservation_manager@example.test", true],
      ["receptionist@example.test", false],
      ["accountant@example.test", false],
      ["marketing_manager@example.test", false],
      ["housekeeping_staff@example.test", false],
      ["maintenance_staff@example.test", false],
    ] as const;

    for (const [email, canReadStaff] of cases) {
      const { agent } = await signIn(email, "resort", resortA);
      const staffResponse = await agent.get("/api/v1/auth/staff");
      expect(staffResponse.status).toBe(canReadStaff ? 200 : 403);

      const resortResponse = await agent.get(`/api/v1/resorts/${resortA}`);
      expect(resortResponse.status).toBe(200);
      await agent.get(`/api/v1/resorts/${resortB}`).expect(403);
    }
  });

  it("enforces platform role separation", async () => {
    const { agent: superAdmin } = await signIn("platform-admin@example.test", "platform");
    await superAdmin.get("/api/v1/auth/platform/roles").expect(200);
    await superAdmin.get("/api/v1/auth/platform/users").expect(200);

    const { agent: support } = await signIn("platform-support@example.test", "platform");
    await support
      .get("/api/v1/auth/permissions")
      .expect(200)
      .expect(({ body }) => {
        expect(body.permissions).toContain("platform.support.read");
        expect(body.permissions).not.toContain("platform.users.manage");
      });
    await support.get("/api/v1/auth/platform/roles").expect(403);
    await support.get("/api/v1/auth/platform/users").expect(403);
  });

  it("limits guest access to the authenticated guest and resort", async () => {
    const { agent: guest } = await signIn("guest-a@example.test", "guest", resortA);
    await guest
      .get("/api/v1/auth/guest/me")
      .expect(200)
      .expect(({ body }) => {
        expect(body.email.toLowerCase()).toBe("guest-a@example.test");
      });
    const bookings = await guest.get("/api/v1/auth/guest/bookings").expect(200);
    expect(Array.isArray(bookings.body)).toBe(true);

    await guest.get(`/api/v1/resorts/${resortB}`).expect(403);
    await guest.get("/api/v1/auth/staff").expect(403);
  });

  it("allows authorized staff activation changes but blocks other roles", async () => {
    const target = await prisma.user.findUniqueOrThrow({
      where: { email: "receptionist@example.test" },
      select: { id: true },
    });
    const { agent: accountant, csrfCookie: accountantCsrf } = await signIn(
      "accountant@example.test",
      "resort",
      resortA,
    );
    await accountant
      .patch(`/api/v1/auth/staff/${target.id}/status`)
      .set("x-csrf-token", accountantCsrf)
      .send({ status: "inactive" })
      .expect(403);

    const { agent: manager, csrfCookie: managerCsrf } = await signIn(
      "general_manager@example.test",
      "resort",
      resortA,
    );
    await manager
      .patch(`/api/v1/auth/staff/${target.id}/status`)
      .set("x-csrf-token", managerCsrf)
      .send({ status: "inactive" })
      .expect(200);

    const { agent: owner, csrfCookie: ownerCsrf } = await signIn(
      "resort-a-admin@example.test",
      "resort",
      resortA,
    );
    await owner
      .patch(`/api/v1/auth/staff/${target.id}/status`)
      .set("x-csrf-token", ownerCsrf)
      .send({ status: "active" })
      .expect(200);
  });
});
