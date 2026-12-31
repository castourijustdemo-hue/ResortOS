import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AuthModule } from "../src/auth/auth.module";
import { DatabaseModule } from "../src/common/database/database.module";
import { PrismaService } from "../src/common/database/prisma.service";
import { OperationsModule } from "../src/operations/operations.module";

jest.setTimeout(180_000);

const resortA = "11111111-1111-4111-8111-111111111111";
const resortB = "22222222-2222-4222-8222-222222222222";

describe("Resort operations API", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const password = process.env.SEED_PASSWORD;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, OperationsModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    prisma = app.get(PrismaService);
    if (!password) throw new Error("SEED_PASSWORD is required for operations e2e tests");
  });

  afterAll(async () => {
    await app.close();
  });

  async function signIn(email: string, resortId = resortA) {
    const agent = request.agent(app.getHttpServer());
    const response = await agent
      .post("/api/v1/auth/login")
      .send({ email, password, resort_id: resortId, scope: "resort" })
      .expect(200);
    const cookies = response.headers["set-cookie"];
    const csrf = (Array.isArray(cookies) ? cookies : cookies ? [cookies] : [])
      .find((cookie: string) => cookie.startsWith("castouri_csrf="))
      ?.split(";")[0]
      ?.slice("castouri_csrf=".length);
    if (!csrf) throw new Error("Login response did not set a CSRF cookie");
    return { agent, csrf };
  }

  it("serves live dashboard data and protects room, inventory, rates, offers and guests by resort", async () => {
    const { agent, csrf } = await signIn("resort-a-admin@example.test");
    const dashboard = await agent.get("/api/v1/resort-operations/dashboard").expect(200);
    expect(dashboard.body.resort.name).toBe("Castouri Cove");
    expect(dashboard.body.metrics.totalReservations).toEqual(expect.any(Number));
    expect(dashboard.body.metrics.occupancy).toEqual(expect.any(Number));
    expect(dashboard.body.metrics.monthlyRevenue).toEqual(expect.any(Number));

    const typeCode = `OPS${Date.now()}`;
    const type = await agent
      .post("/api/v1/resort-operations/room-types")
      .set("x-csrf-token", csrf)
      .send({ name: "Operations test suite", code: typeCode, baseOccupancy: 2, maxOccupancy: 3 })
      .expect(201);
    const roomTypeId = type.body.id as string;
    let guestId: string | undefined;
    let couponId: string | undefined;
    let ratePlanId: string | undefined;

    try {
      const room = await agent
        .post("/api/v1/resort-operations/rooms")
        .set("x-csrf-token", csrf)
        .send({ roomTypeId, roomNumber: `E${Date.now()}`, floor: "test" })
        .expect(201);
      const roomId = room.body.id as string;
      await agent
        .patch(`/api/v1/resort-operations/rooms/${roomId}`)
        .set("x-csrf-token", csrf)
        .send({ floor: "updated-test" })
        .expect(200);
      const amenity = await agent
        .post(`/api/v1/resort-operations/room-types/${roomTypeId}/amenities`)
        .set("x-csrf-token", csrf)
        .send({ name: "Test amenity" })
        .expect(201);
      await agent
        .patch(`/api/v1/resort-operations/rooms/${roomId}/status`)
        .set("x-csrf-token", csrf)
        .send({ status: "maintenance" })
        .expect(200);
      await agent
        .patch(`/api/v1/resort-operations/housekeeping/rooms/${roomId}/status`)
        .set("x-csrf-token", csrf)
        .send({ status: "cleaning" })
        .expect(200)
        .expect(({ body }) => {
          expect(body.status).toBe("maintenance");
          expect(body.housekeepingStatus).toBe("cleaning");
        });
      await agent
        .patch(`/api/v1/resort-operations/housekeeping/rooms/${roomId}/status`)
        .set("x-csrf-token", csrf)
        .send({ status: "occupied" })
        .expect(400);
      await agent
        .put("/api/v1/resort-operations/inventory")
        .set("x-csrf-token", csrf)
        .send({ roomTypeId, date: "2027-01-15", totalCount: 1, availableCount: 1 })
        .expect(200);
      await agent
        .get("/api/v1/resort-operations/inventory?from=2027-01-15&to=2027-01-15")
        .expect(200)
        .expect(({ body }) => {
          expect(body).toHaveLength(1);
          expect(body[0].availableCount).toBe(1);
        });
      await agent
        .delete(`/api/v1/resort-operations/amenities/${amenity.body.id}`)
        .set("x-csrf-token", csrf)
        .expect(204);
      await agent
        .patch(`/api/v1/resort-operations/room-types/${roomTypeId}`)
        .set("x-csrf-token", csrf)
        .send({ description: "Updated from e2e" })
        .expect(200);

      const foreignType = await prisma.roomType.findFirst({
        where: { resortId: resortB, deletedAt: null },
        select: { id: true },
      });
      expect(foreignType).toBeTruthy();
      await agent
        .patch(`/api/v1/resort-operations/room-types/${foreignType!.id}`)
        .set("x-csrf-token", csrf)
        .send({ name: "Cross-tenant edit" })
        .expect(404);

      const plan = await agent
        .post("/api/v1/resort-operations/rate-plans")
        .set("x-csrf-token", csrf)
        .send({
          roomTypeId,
          name: "Operations test rate",
          code: `R${Date.now()}`,
          currency: "USD",
          baseAmount: 125,
        })
        .expect(201);
      ratePlanId = plan.body.id as string;
      const season = await agent
        .post("/api/v1/resort-operations/seasonal-rates")
        .set("x-csrf-token", csrf)
        .send({ ratePlanId, startDate: "2027-01-01", endDate: "2027-01-31", amount: 150 })
        .expect(201);
      await agent
        .patch(`/api/v1/resort-operations/seasonal-rates/${season.body.id}`)
        .set("x-csrf-token", csrf)
        .send({ amount: 175 })
        .expect(200);
      await agent
        .delete(`/api/v1/resort-operations/seasonal-rates/${season.body.id}`)
        .set("x-csrf-token", csrf)
        .expect(204);
      await agent
        .patch(`/api/v1/resort-operations/rate-plans/${ratePlanId}`)
        .set("x-csrf-token", csrf)
        .send({ baseAmount: 135 })
        .expect(200);

      const coupon = await agent
        .post("/api/v1/resort-operations/coupons")
        .set("x-csrf-token", csrf)
        .send({ code: `OPS${Date.now()}`, type: "percentage", value: 15 })
        .expect(201);
      couponId = coupon.body.id as string;
      await agent
        .patch(`/api/v1/resort-operations/coupons/${couponId}`)
        .set("x-csrf-token", csrf)
        .send({ status: "inactive" })
        .expect(200);
      await agent
        .delete(`/api/v1/resort-operations/coupons/${couponId}`)
        .set("x-csrf-token", csrf)
        .expect(204);

      const guest = await agent
        .post("/api/v1/resort-operations/guests")
        .set("x-csrf-token", csrf)
        .send({
          firstName: "Operations",
          lastName: "Guest",
          email: `ops-${Date.now()}@example.test`,
        })
        .expect(201);
      guestId = guest.body.id as string;
      await agent
        .patch(`/api/v1/resort-operations/guests/${guestId}`)
        .set("x-csrf-token", csrf)
        .send({ phone: "+15550000000" })
        .expect(200);
      await agent
        .delete(`/api/v1/resort-operations/guests/${guestId}`)
        .set("x-csrf-token", csrf)
        .expect(204);

      const { agent: receptionist, csrf: receptionistCsrf } = await signIn(
        "receptionist@example.test",
      );
      await receptionist.get("/api/v1/resort-operations/rooms").expect(200);
      await receptionist
        .post("/api/v1/resort-operations/room-types")
        .set("x-csrf-token", receptionistCsrf)
        .send({ name: "Forbidden category", code: `NO${Date.now()}` })
        .expect(403);
    } finally {
      await prisma.roomInventory.deleteMany({ where: { resortId: resortA, roomTypeId } });
      await prisma.roomAmenity.deleteMany({ where: { resortId: resortA, roomTypeId } });
      await prisma.room.deleteMany({ where: { resortId: resortA, roomTypeId } });
      if (ratePlanId) {
        await prisma.seasonalRate.deleteMany({ where: { resortId: resortA, ratePlanId } });
        await prisma.ratePlan.deleteMany({ where: { resortId: resortA, id: ratePlanId } });
      }
      await prisma.roomType.deleteMany({ where: { resortId: resortA, id: roomTypeId } });
      if (couponId) await prisma.coupon.deleteMany({ where: { resortId: resortA, id: couponId } });
      if (guestId) await prisma.guest.deleteMany({ where: { resortId: resortA, id: guestId } });
    }
  });
});
