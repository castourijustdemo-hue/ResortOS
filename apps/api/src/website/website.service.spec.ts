import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { PrismaService } from "../common/database/prisma.service";
import { PlatformService } from "../platform/platform.service";
import { WebsiteService } from "./website.service";

type WebsitePrismaMock = {
  resortDomain: { findFirst: jest.Mock };
  resort: { findFirst: jest.Mock };
  websiteSettings: { findUnique: jest.Mock };
  websitePage: { findFirst: jest.Mock; findMany: jest.Mock };
  roomType: { findMany: jest.Mock };
};

describe("WebsiteService settings validation", () => {
  let service: WebsiteService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebsiteService,
        {
          provide: PrismaService,
          useValue: { websiteSettings: { upsert: jest.fn() } },
        },
        { provide: PlatformService, useValue: { assertModuleEntitled: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(WebsiteService);
  });

  it("rejects unknown templates", async () => {
    await expect(
      service.updateSettings("resort-id", { template: "unregistered-template" }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("requires the default language to be supported and locales to be unique", async () => {
    await expect(
      service.updateSettings("resort-id", { locale: "fr", supportedLocales: ["en"] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateSettings("resort-id", { supportedLocales: ["en", "en"] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("WebsiteService public resort resolution", () => {
  const resort = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Resort A",
    slug: "resort-a",
    timezone: "UTC",
    currency: "USD",
    status: "active",
    deletedAt: null,
  };
  let service: WebsiteService;
  let prisma: WebsitePrismaMock;
  let platform: { assertModuleEntitled: jest.Mock };

  beforeEach(() => {
    prisma = {
      resortDomain: { findFirst: jest.fn().mockResolvedValue(null) },
      resort: { findFirst: jest.fn().mockResolvedValue(resort) },
      websiteSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      websitePage: {
        findFirst: jest.fn().mockResolvedValue({
          id: "home-page",
          resortId: resort.id,
          locale: "en",
          type: "home",
          slug: "home",
          title: "Welcome",
          excerpt: null,
          content: {},
          heroImage: null,
          seoTitle: null,
          seoDescription: null,
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      roomType: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "room-type-a",
            name: "Ocean suite",
            description: "A bright suite by the water.",
            imageUrl: "https://images.example.test/ocean-suite.jpg",
          },
        ]),
      },
    };
    platform = { assertModuleEntitled: jest.fn() };
    service = new WebsiteService(
      prisma as unknown as PrismaService,
      platform as unknown as PlatformService,
    );
  });

  it("does not resolve a resort slug on an unverified external host", async () => {
    await expect(
      service.publicPage("unknown.example", "resort-a", "/", "en"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.resort.findFirst).not.toHaveBeenCalled();
  });

  it("uses a supplied resort slug only for local development hosts", async () => {
    const result = await service.publicPage("localhost:3000", "resort-a", "/", "en");

    expect(result.resort.slug).toBe("resort-a");
    expect(result.roomTypes).toEqual([
      {
        id: "room-type-a",
        name: "Ocean suite",
        description: "A bright suite by the water.",
        imageUrl: "https://images.example.test/ocean-suite.jpg",
      },
    ]);
    expect(prisma.roomType.findMany).toHaveBeenCalledWith({
      where: {
        resortId: resort.id,
        status: "active",
        archivedAt: null,
        deletedAt: null,
        imageUrl: { not: null },
      },
      select: { id: true, name: true, description: true, imageUrl: true },
      orderBy: { name: "asc" },
    });
    expect(prisma.resort.findFirst).toHaveBeenCalledWith({
      where: { slug: "resort-a", status: "active", deletedAt: null },
    });
  });

  it("uses the verified domain's resort instead of a different supplied slug", async () => {
    prisma.resortDomain.findFirst.mockResolvedValue({
      resort: { ...resort, slug: "verified-resort" },
    });

    const result = await service.publicPage("verified.example", "different-resort", "/", "en");

    expect(result.resort.slug).toBe("verified-resort");
    expect(prisma.resort.findFirst).not.toHaveBeenCalled();
    expect(platform.assertModuleEntitled).toHaveBeenCalledWith(resort.id, "website");
  });
});
