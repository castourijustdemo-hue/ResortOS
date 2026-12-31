import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { BookingService } from "../booking/booking.service";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import { AiConciergeService } from "./ai-concierge.service";
import { PlatformService } from "../platform/platform.service";

describe("AiConciergeService tenant and consent boundaries", () => {
  const prisma = {
    aiConciergeConfig: {
      findUnique: jest.fn(),
    },
    aiConciergeConversation: {
      create: jest.fn(),
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
    },
    resort: {
      findFirst: jest.fn(),
    },
    resortDomain: {
      findFirst: jest.fn(),
    },
  };
  let service: AiConciergeService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        AiConciergeService,
        { provide: PrismaService, useValue: prisma },
        { provide: SecretEncryptionService, useValue: {} },
        { provide: BookingService, useValue: {} },
        {
          provide: PlatformService,
          useValue: {
            assertModuleEntitled: jest.fn(),
            assertAiUsageAvailable: jest.fn(),
          },
        },
      ],
    }).compile();
    service = moduleRef.get(AiConciergeService);
  });

  it("rejects conversation creation until consent is explicitly granted", async () => {
    await expect(
      service.startConversation({ domain: "resort.example", consent: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.resortDomain.findFirst).not.toHaveBeenCalled();
    expect(prisma.aiConciergeConversation.create).not.toHaveBeenCalled();
  });

  it("resolves tenant context from a verified domain rather than a submitted resort ID", async () => {
    prisma.resortDomain.findFirst.mockResolvedValue({
      resort: {
        id: "resort-a",
        name: "Resort A",
        slug: "resort-a",
        currency: "USD",
        status: "active",
        deletedAt: null,
      },
    });
    prisma.aiConciergeConfig.findUnique.mockResolvedValue({
      enabled: true,
      apiKeyEncrypted: "encrypted-key",
      consentText: null,
      retentionDays: 14,
      supportedLanguages: ["en"],
    });

    await service.publicConfig({ domain: "resort.example", resortId: "resort-b" }, "api.internal");

    expect(prisma.resortDomain.findFirst).toHaveBeenCalledWith({
      where: { domain: "resort.example", status: "verified", deletedAt: null },
      include: { resort: true },
    });
    expect(prisma.aiConciergeConfig.findUnique).toHaveBeenCalledWith({
      where: { resortId: "resort-a" },
    });
  });

  it("scopes transcript access to the authenticated resort", async () => {
    prisma.aiConciergeConfig.findUnique.mockResolvedValue({ retentionDays: 30 });
    prisma.aiConciergeConversation.deleteMany.mockResolvedValue({ count: 0 });
    prisma.aiConciergeConversation.findFirst.mockResolvedValue(null);

    await expect(service.conversationDetail("resort-a", "conversation-b")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.aiConciergeConversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "conversation-b", resortId: "resort-a" } }),
    );
  });
});
