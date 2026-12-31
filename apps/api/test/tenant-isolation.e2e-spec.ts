import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AuthModule } from "../src/auth/auth.module";
import { DatabaseModule } from "../src/common/database/database.module";
import { TenantModule } from "../src/tenant/tenant.module";

jest.setTimeout(30_000);

const resortA = "11111111-1111-4111-8111-111111111111";
const resortB = "22222222-2222-4222-8222-222222222222";

describe("Tenant isolation API", () => {
  let app: INestApplication;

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
  });

  afterAll(async () => {
    await app.close();
  });

  it("allows a resort A session to read only resort A", async () => {
    const agent = request.agent(app.getHttpServer());

    await agent
      .post("/api/v1/auth/login")
      .send({
        email: "resort-a-admin@example.test",
        password: process.env.SEED_PASSWORD,
        resort_id: resortA,
      })
      .expect(200);

    await agent
      .get(`/api/v1/resorts/${resortA}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.id).toBe(resortA);
        expect(body.slug).toBe("castouri-resort-a");
      });

    await agent.get(`/api/v1/resorts/${resortB}`).expect(403);
  });

  it("rejects a request with no session", async () => {
    await request(app.getHttpServer()).get(`/api/v1/resorts/${resortA}`).expect(401);
  });
});
