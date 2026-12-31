import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AuthModule } from "../src/auth/auth.module";
import { DatabaseModule } from "../src/common/database/database.module";
import { PrismaService } from "../src/common/database/prisma.service";
import { WebsiteModule } from "../src/website/website.module";

jest.setTimeout(180_000);

const resortA = "11111111-1111-4111-8111-111111111111";
const resortB = "22222222-2222-4222-8222-222222222222";

describe("Resort website CMS", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const password = process.env.SEED_PASSWORD;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, WebsiteModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    prisma = app.get(PrismaService);
    if (!password) throw new Error("SEED_PASSWORD is required for website CMS e2e tests");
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
    const csrfToken = (Array.isArray(cookies) ? cookies : cookies ? [cookies] : [])
      .find((cookie: string) => cookie.startsWith("castouri_csrf="))
      ?.split(";")[0]
      ?.slice("castouri_csrf=".length);
    if (!csrfToken) throw new Error("Login response did not set a CSRF cookie");
    return { agent, csrfToken };
  }

  it("supports draft, preview, publish, update, unpublish and archive flows", async () => {
    const { agent, csrfToken } = await signIn("resort-a-admin@example.test");
    const slug = `e2e-cms-page-${Date.now()}`;
    const draftResponse = await agent
      .post("/api/v1/website/cms/pages")
      .set("x-csrf-token", csrfToken)
      .send({
        locale: "en",
        type: "page",
        slug,
        title: "CMS test page",
        excerpt: "Draft copy",
        content: { sections: [{ heading: "Draft section", body: "Saved in PostgreSQL" }] },
        seoTitle: "CMS test metadata",
      })
      .expect(201);
    const pageId = draftResponse.body.id as string;
    await agent
      .get(`/api/v1/website/cms/pages/${pageId}/preview`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.status).toBe("draft");
        expect(body.content.sections[0].body).toBe("Saved in PostgreSQL");
      });
    await request(app.getHttpServer())
      .get(`/api/v1/website/public?resort=castouri-resort-a&path=${slug}`)
      .expect(404);

    await agent
      .post(`/api/v1/website/cms/pages/${pageId}/publish`)
      .set("x-csrf-token", csrfToken)
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/v1/website/public?resort=castouri-resort-a&path=${slug}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.page.title).toBe("CMS test page");
        expect(body.resort.slug).toBe("castouri-resort-a");
      });

    await agent
      .patch(`/api/v1/website/cms/pages/${pageId}`)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Updated CMS page", seoDescription: "Updated metadata" })
      .expect(200);
    await agent
      .post(`/api/v1/website/cms/pages/${pageId}/unpublish`)
      .set("x-csrf-token", csrfToken)
      .expect(201);
    await request(app.getHttpServer())
      .get("/api/v1/website/public?resort=castouri-resort-a&path=e2e-cms-page")
      .expect(404);
    await agent
      .delete(`/api/v1/website/cms/pages/${pageId}`)
      .set("x-csrf-token", csrfToken)
      .expect(204);
  });

  it("persists design settings and serves the seeded resort homepage", async () => {
    const { agent, csrfToken } = await signIn("resort-a-admin@example.test");
    const cmsResponse = await agent.get("/api/v1/website/cms").expect(200);
    expect(cmsResponse.body.settings.template).toBe("coastal-editorial");
    expect(cmsResponse.body.pages.length).toBeGreaterThanOrEqual(17);

    await agent
      .put("/api/v1/website/cms/settings")
      .set("x-csrf-token", csrfToken)
      .send({
        locale: "en",
        supportedLocales: ["en", "fr"],
        template: "garden-retreat",
        branding: { accentColor: "#225544" },
        navigation: [{ label: "Story", href: "/about" }],
        socialLinks: { instagram: "https://instagram.com/example" },
        seoDefaults: { title: "Custom resort title" },
      })
      .expect(200);

    await request(app.getHttpServer())
      .get("/api/v1/website/public?resort=castouri-resort-a&path=/")
      .expect(200)
      .expect(({ body }) => {
        expect(body.resort.name).toBe("Castouri Cove");
        expect(body.page.slug).toBe("home");
        expect(body.settings.branding.accentColor).toBe("#225544");
      });
    await agent
      .put("/api/v1/website/cms/settings")
      .set("x-csrf-token", csrfToken)
      .send({
        locale: cmsResponse.body.settings.locale,
        supportedLocales: cmsResponse.body.settings.supportedLocales,
        template: cmsResponse.body.settings.template,
        branding: cmsResponse.body.settings.branding,
        navigation: cmsResponse.body.settings.navigation,
        socialLinks: cmsResponse.body.settings.socialLinks,
        seoDefaults: cmsResponse.body.settings.seoDefaults,
      })
      .expect(200);
  });

  it("includes published dining and wellness pages in public homepage data", async () => {
    const suffix = Date.now();
    const pages = [
      { type: "dining", slug: `e2e-dining-${suffix}`, title: "Test dining" },
      { type: "wellness", slug: `e2e-wellness-${suffix}`, title: "Test wellness" },
    ];
    const slugs = pages.map((page) => page.slug);
    try {
      await prisma.websitePage.createMany({
        data: pages.map((page) => ({
          resortId: resortA,
          locale: "en",
          type: page.type,
          slug: page.slug,
          title: page.title,
          content: {},
          status: "published",
          publishedAt: new Date(),
        })),
      });

      await request(app.getHttpServer())
        .get("/api/v1/website/public?resort=castouri-resort-a&path=/")
        .expect(200)
        .expect(({ body }) => {
          expect(body.featuredPages).toEqual(
            expect.arrayContaining([expect.objectContaining({ type: "dining" })]),
          );
          expect(body.featuredPages).toEqual(
            expect.arrayContaining([expect.objectContaining({ type: "wellness" })]),
          );
        });
    } finally {
      await prisma.websitePage.deleteMany({
        where: { resortId: resortA, locale: "en", slug: { in: slugs } },
      });
    }
  });

  it("blocks unauthorized roles and prevents cross-resort page mutation", async () => {
    const { agent: receptionist } = await signIn("receptionist@example.test");
    await receptionist.get("/api/v1/website/cms").expect(403);

    const foreignPage = await prisma.websitePage.create({
      data: {
        resortId: resortB,
        locale: "en",
        type: "page",
        slug: "foreign-cms-isolation-test",
        title: "Resort B private draft",
        content: {},
      },
    });
    const { agent: ownerA, csrfToken: ownerCsrf } = await signIn(
      "resort-a-admin@example.test",
      resortA,
    );
    await ownerA
      .patch(`/api/v1/website/cms/pages/${foreignPage.id}`)
      .set("x-csrf-token", ownerCsrf)
      .send({ title: "Unauthorized edit" })
      .expect(404);
    await ownerA
      .delete(`/api/v1/website/cms/pages/${foreignPage.id}`)
      .set("x-csrf-token", ownerCsrf)
      .expect(404);

    await prisma.websitePage.delete({ where: { id: foreignPage.id } });
  });
});
