import { ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { HealthService } from "../health/health.service";
import { PrismaService } from "../common/database/prisma.service";
import { PlatformService, subscriptionHasModule, subscriptionIsUsable } from "./platform.service";

describe("PlatformService SaaS lifecycle", () => {
  let service: PlatformService;
  let prisma: Record<string, any>;
  let tx: Record<string, any>;

  beforeEach(() => {
    tx = {
      resort: { create: jest.fn() },
      websiteSettings: { create: jest.fn() },
      resortProvisioning: { create: jest.fn() },
      resortDeployment: { create: jest.fn() },
      resortDomain: { create: jest.fn() },
      subscription: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      subscriptionInvoice: { create: jest.fn() },
      paymentGatewayConfig: { create: jest.fn() },
      communicationConfig: { create: jest.fn() },
      oTAChannel: { findUnique: jest.fn() },
      oTAConnection: { create: jest.fn() },
      auditLog: { create: jest.fn() },
      userSession: { updateMany: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn(async (callback: (transaction: Record<string, any>) => unknown) =>
        callback(tx),
      ),
      subscriptionPlan: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn() },
      resort: { findFirst: jest.fn(), findMany: jest.fn() },
      resortDomain: { create: jest.fn() },
      subscription: { findFirst: jest.fn(), findMany: jest.fn() },
      subscriptionInvoice: { findMany: jest.fn(), findUnique: jest.fn() },
      resortDeployment: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      resortProvisioning: { findUnique: jest.fn(), findMany: jest.fn() },
      resortCustomerRequest: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      aiConciergeUsage: { count: jest.fn() },
    };
    service = new PlatformService(
      prisma as unknown as PrismaService,
      { getReadiness: jest.fn() } as unknown as HealthService,
      {
        encryptPaymentSecret: jest.fn((value: string) => Buffer.from(value).toString("base64")),
        encryptCommunicationSecret: jest.fn((value: string) =>
          Buffer.from(value).toString("base64"),
        ),
        encryptOtaSecret: jest.fn((value: string) => Buffer.from(value).toString("base64")),
      } as never,
    );
    tx.oTAChannel.findUnique.mockResolvedValue({ id: "channel-id" });
  });

  it("provisions a resort, website settings and a configured trial atomically", async () => {
    const plan = {
      id: "plan-id",
      code: "starter",
      name: "Starter",
      description: null,
      modules: ["website", "cms", "enquiries"],
      modulePricing: {},
      usageLimits: {},
      monthlyAmount: null,
      annualAmount: null,
      currency: "USD",
      packageType: "website_starter",
      deploymentModel: "shared",
      implementationFee: new Prisma.Decimal(0),
      trialDays: 14,
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    prisma.subscriptionPlan.findUnique.mockResolvedValue(plan);
    tx.resort.create.mockResolvedValue({
      id: "resort-id",
      name: "Ocean Resort",
      slug: "ocean-resort",
      status: "active",
    });
    tx.subscription.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: "subscription-id",
      ...data,
    }));
    tx.websiteSettings.create.mockResolvedValue({ id: "website-id" });
    tx.auditLog.create.mockResolvedValue({});

    const result = await service.createResort("admin-id", {
      name: "Ocean Resort",
      slug: "Ocean-Resort",
      planCode: "starter",
    });

    expect(result.subscription.status).toBe("trialing");
    expect(result.subscription.plan.code).toBe("starter");
    expect(tx.websiteSettings.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-id",
          template: "coastal-editorial",
        }),
      }),
    );
    expect(tx.subscription.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-id",
          status: "trialing",
          amount: new Prisma.Decimal(0),
          billingInterval: "monthly",
        }),
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it("activates a selected plan and creates a billing record", async () => {
    const plan = {
      id: "plan-id",
      code: "professional",
      name: "Professional",
      modules: ["reports"],
      modulePricing: {},
      usageLimits: {},
      monthlyAmount: new Prisma.Decimal(125),
      annualAmount: new Prisma.Decimal(1250),
      currency: "USD",
      trialDays: 14,
      status: "active",
    };
    prisma.resort.findFirst.mockResolvedValue({ id: "resort-id", status: "active" });
    prisma.subscriptionPlan.findUnique.mockResolvedValue(plan);
    tx.subscription.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: "new-subscription",
      ...data,
    }));
    tx.subscriptionInvoice.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => ({ id: "invoice-id", ...data }),
    );
    tx.auditLog.create.mockResolvedValue({});

    const result = await service.changeSubscription("admin-id", "resort-id", {
      planCode: "professional",
      billingInterval: "annual",
    });

    expect(tx.subscription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resortId: "resort-id",
          status: { in: ["active", "trialing", "past_due"] },
        }),
      }),
    );
    expect(result.status).toBe("active");
    expect(result.amount).toEqual(new Prisma.Decimal(1250));
    expect(result.invoice.status).toBe("open");
    expect(result.invoice.currency).toBe("USD");
  });

  it("creates a configurable package with limits, integrations, service levels and licence terms", async () => {
    tx.auditLog.create.mockResolvedValue({});
    tx.subscriptionPlan = { create: jest.fn().mockImplementation(({ data }) => data) };

    const result = await service.createPlan("admin-id", {
      code: "white-label-custom",
      name: "White Label Custom",
      packageType: "white_label_ownership",
      deploymentModel: "hybrid",
      modules: ["website_cms", "booking_engine", "whatsapp"],
      usageLimits: { rooms: 200 },
      integrations: { paymentGateway: ["stripe"] },
      serviceLevels: { responseHours: 4 },
      licenseTerms: { whiteLabelUsageRights: true, sourceCodeLicense: false },
      implementationFee: 500,
    });

    expect(result).toMatchObject({
      packageType: "white_label_ownership",
      deploymentModel: "hybrid",
      modules: ["website_cms", "booking_engine", "whatsapp"],
    });
    expect(tx.subscriptionPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          usageLimits: { rooms: 200 },
          serviceLevels: { responseHours: 4 },
          implementationFee: new Prisma.Decimal(500),
        }),
      }),
    );
  });

  it("persists onboarding data and encrypted integration credentials for custom domains", async () => {
    const plan = {
      code: "professional",
      name: "Professional",
      modules: ["website_cms"],
      packageType: "resort_professional",
      deploymentModel: "shared",
      implementationFee: new Prisma.Decimal(250),
      monthlyAmount: new Prisma.Decimal(100),
      annualAmount: new Prisma.Decimal(1000),
      currency: "USD",
      trialDays: 0,
      status: "active",
    };
    prisma.subscriptionPlan.findUnique.mockResolvedValue(plan);
    tx.resort.create.mockResolvedValue({
      id: "resort-id",
      name: "Coast",
      slug: "coast",
      status: "active",
    });
    tx.subscription.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: "sub-id",
      ...data,
    }));
    tx.subscriptionInvoice.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => ({ id: "invoice-id", ...data }),
    );
    tx.auditLog.create.mockResolvedValue({});

    await service.createResort("admin-id", {
      name: "Coast",
      slug: "coast",
      planCode: "professional",
      websiteDomain: "stay.coast.example",
      businessInformation: { legalName: "Coast Ltd" },
      contactInformation: { email: "owner@coast.example" },
      roomCategories: [{ name: "Ocean View" }],
      roomInventory: [{ category: "Ocean View", quantity: 20 }],
      pricing: [{ category: "Ocean View", baseRate: 250 }],
      facilities: [{ name: "Pool" }],
      images: ["https://cdn.example/resort.jpg"],
      integrationSettings: {
        paymentGateway: {
          provider: "stripe",
          credentials: { secretKey: "private-payment-key" },
        },
        whatsapp: {
          provider: "meta",
          credentials: {
            accessToken: "private-whatsapp-token",
            phoneNumberId: "phone-123",
            graphApiVersion: "v21.0",
          },
        },
        otaConnections: {
          connections: [
            {
              channelCode: "booking_com",
              name: "Primary Booking.com",
              credentials: { clientSecret: "private-ota-secret" },
            },
          ],
        },
      },
    });

    expect(tx.resortDomain.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { resortId: "resort-id", domain: "stay.coast.example", status: "pending" },
      }),
    );
    expect(tx.resortProvisioning.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          businessInformation: { legalName: "Coast Ltd" },
          roomCategories: [{ name: "Ocean View" }],
        }),
      }),
    );
    const savedIntegrations =
      tx.resortProvisioning.create.mock.calls[0][0].data.integrationSettings;
    expect(JSON.stringify(savedIntegrations)).not.toContain("private-payment-key");
    expect(JSON.stringify(savedIntegrations)).not.toContain("private-whatsapp-token");
    expect(JSON.stringify(savedIntegrations)).not.toContain("private-ota-secret");
    expect(tx.subscriptionInvoice.create).toHaveBeenCalledTimes(2);
    expect(tx.subscriptionInvoice.create.mock.calls[1][0].data).toMatchObject({
      chargeType: "setup",
      amount: new Prisma.Decimal(250),
    });
    expect(tx.paymentGatewayConfig.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ provider: "stripe", enabled: false }),
      }),
    );
    expect(tx.communicationConfig.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ channel: "whatsapp", provider: "meta", enabled: false }),
      }),
    );
    expect(tx.oTAConnection.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channelId: "channel-id",
          status: "pending",
        }),
      }),
    );
  });

  it("leaves dedicated deployment provisioning pending until infrastructure is ready", async () => {
    const plan = {
      code: "dedicated",
      name: "Dedicated",
      modules: ["website_cms"],
      packageType: "dedicated_deployment",
      deploymentModel: "dedicated",
      implementationFee: new Prisma.Decimal(0),
      monthlyAmount: new Prisma.Decimal(100),
      annualAmount: new Prisma.Decimal(1000),
      currency: "USD",
      trialDays: 0,
      status: "active",
    };
    prisma.subscriptionPlan.findUnique.mockResolvedValue(plan);
    tx.resort.create.mockResolvedValue({
      id: "resort-id",
      name: "Coast",
      slug: "coast",
      status: "active",
    });
    tx.subscription.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: "sub-id",
      ...data,
    }));
    tx.subscriptionInvoice.create.mockResolvedValue({ id: "invoice-id" });
    tx.auditLog.create.mockResolvedValue({});

    await service.createResort("admin-id", {
      name: "Coast",
      slug: "coast",
      planCode: "dedicated",
    });

    expect(tx.resortDeployment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ model: "dedicated", status: "requested" }),
      }),
    );
  });

  it("returns only the authenticated resort's own subscription and invoices", async () => {
    prisma.subscription.findFirst.mockResolvedValue({ id: "own-subscription" });
    prisma.subscriptionInvoice.findMany.mockResolvedValue([]);
    prisma.resortDeployment.findUnique.mockResolvedValue(null);
    prisma.resortProvisioning.findUnique.mockResolvedValue(null);
    prisma.resortCustomerRequest.findMany.mockResolvedValue([]);

    await service.resortSubscription("resort-a");

    expect(prisma.subscription.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { resortId: "resort-a", deletedAt: null } }),
    );
    expect(prisma.subscriptionInvoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId: "resort-a" },
        take: 100,
      }),
    );
  });

  it("treats expired terms as unusable and resolves new module names to legacy routes", () => {
    const expired = {
      id: "expired",
      resortId: "resort-a",
      status: "active",
      deletedAt: null,
      endsAt: null,
      currentPeriodEnd: new Date("2025-01-01T00:00:00Z"),
      trialEndsAt: null,
      moduleOverrides: {},
      plan: { code: "starter", name: "Starter", status: "active", modules: ["website_cms"] },
    } as never;
    const active = {
      id: "active",
      resortId: "resort-a",
      status: "active",
      deletedAt: null,
      endsAt: null,
      currentPeriodEnd: null,
      trialEndsAt: null,
      moduleOverrides: {},
      plan: {
        code: "professional",
        name: "Professional",
        status: "active",
        modules: ["payment_gateway", "housekeeping"],
      },
    } as never;

    expect(subscriptionIsUsable(expired, new Date("2026-01-01T00:00:00Z"))).toBe(false);
    expect(subscriptionHasModule(active, "payments")).toBe(true);
    expect(subscriptionHasModule(active, "advanced_operations")).toBe(true);
  });

  it("merges module overrides and denies modules removed from the active plan", async () => {
    const subscription = {
      id: "subscription-id",
      resortId: "resort-id",
      status: "active",
      deletedAt: null,
      endsAt: null,
      trialEndsAt: null,
      currentPeriodEnd: null,
      billingInterval: "monthly",
      moduleOverrides: { enable: ["ai_concierge"], disable: ["reports"] },
      plan: {
        code: "enterprise",
        name: "Enterprise",
        status: "active",
        modules: ["reports", "ai_concierge"],
        usageLimits: {},
        modulePricing: {},
      },
    };
    prisma.subscription.findFirst.mockResolvedValue(subscription);

    const result = await service.entitlements("resort-id");

    expect(result.resortId).toBe("resort-id");
    expect(result.modules).toEqual(["ai_concierge"]);
    await service.assertModuleEntitled("resort-id", "ai_concierge");
    await expect(service.assertModuleEntitled("resort-id", "reports")).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.subscription.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId: "resort-id", deletedAt: null },
      }),
    );
  });

  it("enforces the configured monthly AI response limit", async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: "subscription-id",
      resortId: "resort-id",
      status: "active",
      deletedAt: null,
      endsAt: null,
      currentPeriodEnd: null,
      trialEndsAt: null,
      moduleOverrides: {},
      plan: {
        code: "enterprise",
        name: "Enterprise",
        status: "active",
        modules: ["ai_concierge"],
        modulePricing: {},
        usageLimits: { aiResponsesPerMonth: 2 },
      },
    });
    prisma.aiConciergeUsage.count.mockResolvedValue(2);

    await expect(service.assertAiUsageAvailable("resort-id")).rejects.toThrow(
      "monthly AI response limit",
    );
    expect(prisma.aiConciergeUsage.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ resortId: "resort-id" }),
      }),
    );
  });

  it("suspends a subscription and revokes all resort sessions", async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: "subscription-id",
      resortId: "resort-id",
      status: "active",
      canceledAt: null,
    });
    tx.subscription.update.mockResolvedValue({ id: "subscription-id", status: "suspended" });
    tx.userSession.updateMany.mockResolvedValue({ count: 3 });
    tx.auditLog.create.mockResolvedValue({});

    const result = await service.setSubscriptionStatus("admin-id", "subscription-id", "suspended");

    expect(result.status).toBe("suspended");
    expect(tx.userSession.updateMany).toHaveBeenCalledWith({
      where: { resortId: "resort-id", status: "active" },
      data: expect.objectContaining({ status: "revoked", revokedAt: expect.any(Date) }),
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "platform.subscription_suspended" }),
      }),
    );
  });
});
