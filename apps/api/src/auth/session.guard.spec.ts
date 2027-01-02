import { ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { AuthorizationService } from "./authorization.service";
import { PrismaService } from "../common/database/prisma.service";
import { SessionGuard } from "./session.guard";

describe("SessionGuard subscription suspension", () => {
  it("rejects resort sessions when the latest subscription is suspended", async () => {
    const prisma = {
      userSession: {
        findUnique: jest.fn().mockResolvedValue({
          userId: "user-id",
          resortId: "resort-id",
          scope: "resort",
          status: "active",
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
          user: { status: "active", deletedAt: null },
        }),
      },
      resortStaff: {
        findUnique: jest.fn().mockResolvedValue({
          status: "active",
          resort: { status: "active" },
        }),
      },
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          status: "suspended",
          endsAt: null,
          trialEndsAt: null,
          currentPeriodEnd: null,
        }),
      },
    };
    const authorization = { forSession: jest.fn() };
    const guard = new SessionGuard(
      prisma as unknown as PrismaService,
      authorization as unknown as AuthorizationService,
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as never,
    );
    const request = {
      method: "GET",
      headers: { cookie: "castouri_session=secret-token" },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: jest.fn(),
      getClass: jest.fn(),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.subscription.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId: "resort-id", deletedAt: null },
      }),
    );
    expect(authorization.forSession).not.toHaveBeenCalled();
  });

  it("allows an authenticated resort owner to reach explicitly opted-in billing routes after expiry", async () => {
    const prisma = {
      userSession: {
        findUnique: jest.fn().mockResolvedValue({
          userId: "user-id",
          resortId: "resort-id",
          scope: "resort",
          status: "active",
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
          user: { status: "active", deletedAt: null },
        }),
      },
      resortStaff: {
        findUnique: jest.fn().mockResolvedValue({
          status: "active",
          resort: { status: "active" },
        }),
      },
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          status: "active",
          endsAt: null,
          trialEndsAt: null,
          currentPeriodEnd: new Date(Date.now() - 60_000),
        }),
      },
    };
    const authorization = {
      forSession: jest.fn().mockResolvedValue({ roles: ["owner"], permissions: ["resort.manage"] }),
    };
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(true) };
    const response = { setHeader: jest.fn() };
    const guard = new SessionGuard(
      prisma as unknown as PrismaService,
      authorization as unknown as AuthorizationService,
      reflector as never,
    );
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: "GET",
          headers: { cookie: "castouri_session=secret-token; castouri_csrf=csrf-token" },
        }),
        getResponse: () => response,
      }),
      getHandler: jest.fn(),
      getClass: jest.fn(),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authorization.forSession).toHaveBeenCalledWith("user-id", "resort", "resort-id");
    expect(response.setHeader).toHaveBeenCalledWith("X-CSRF-Token", "csrf-token");
  });
});
