import { ForbiddenException } from "@nestjs/common";
import { ExecutionContext } from "@nestjs/common";
import { PrismaService } from "../common/database/prisma.service";
import { AuthenticatedRequest } from "../auth/session.guard";
import { ModuleEntitlementGuard } from "./module-entitlement.guard";

describe("ModuleEntitlementGuard", () => {
  const request = {
    auth: { scope: "resort", resortId: "resort-a" },
    params: {},
    body: {},
  } as AuthenticatedRequest;
  const context = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const reflector = { getAllAndOverride: jest.fn() };
  const prisma = { subscription: { findFirst: jest.fn() } };
  let guard: ModuleEntitlementGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    request.auth = { scope: "resort", resortId: "resort-a" } as AuthenticatedRequest["auth"];
    request.params = {};
    request.body = {};
    guard = new ModuleEntitlementGuard(reflector as never, prisma as unknown as PrismaService);
    prisma.subscription.findFirst.mockResolvedValue({
      id: "subscription-a",
      resortId: "resort-a",
      status: "active",
      deletedAt: null,
      endsAt: null,
      currentPeriodEnd: null,
      trialEndsAt: null,
      moduleOverrides: {},
      plan: { modules: ["maintenance"] },
    });
  });

  it("denies backend routes whose module is not in the resort entitlement", async () => {
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === "required_resort_module" ? "housekeeping" : undefined,
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("accepts legacy operations packages for their housekeeping routes", async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: "subscription-a",
      resortId: "resort-a",
      status: "active",
      deletedAt: null,
      endsAt: null,
      currentPeriodEnd: null,
      trialEndsAt: null,
      moduleOverrides: {},
      plan: { modules: ["advanced_operations"] },
    });
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === "required_resort_module" ? "housekeeping" : undefined,
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it("does not allow email entitlement to activate WhatsApp endpoints", async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: "subscription-a",
      resortId: "resort-a",
      status: "active",
      deletedAt: null,
      endsAt: null,
      currentPeriodEnd: null,
      trialEndsAt: null,
      moduleOverrides: {},
      plan: { modules: ["email_sms"] },
    });
    request.body = { channel: "whatsapp" };
    reflector.getAllAndOverride.mockImplementation((key: string) =>
      key === "required_communication_module" ? true : undefined,
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
