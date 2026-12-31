import { UnauthorizedException } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { PrismaService } from "../common/database/prisma.service";
import { PasswordService } from "./password.service";
import { MailService } from "./mail.service";
import { SecretEncryptionService } from "./secret-encryption.service";
import { GuestIdentityService } from "../crm/guest-identity.service";

type MockPrisma = {
  loginHistory: { count: jest.Mock; create: jest.Mock };
  user: { findUnique: jest.Mock };
  resortStaff: { findMany: jest.Mock; findUnique: jest.Mock };
  guest: { findFirst: jest.Mock };
  platformUserRole: { findFirst: jest.Mock };
  userSession: { create: jest.Mock };
  auditLog: { create: jest.Mock };
};

describe("AuthService resort login", () => {
  const user = {
    id: "staff-id",
    email: "staff@example.test",
    passwordHash: "hashed-password",
    status: "active",
    deletedAt: null,
    emailVerifiedAt: new Date(),
    mfaEnabled: false,
    mfaSecretEncrypted: null,
  };
  let service: AuthService;
  let prisma: MockPrisma;

  beforeEach(() => {
    prisma = {
      loginHistory: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue(undefined),
      },
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      resortStaff: {
        findMany: jest.fn().mockResolvedValue([
          {
            resortId: "11111111-1111-4111-8111-111111111111",
            resort: { name: "Resort A" },
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          status: "active",
          deletedAt: null,
          resort: { status: "active", deletedAt: null },
        }),
      },
      guest: { findFirst: jest.fn() },
      platformUserRole: { findFirst: jest.fn() },
      userSession: { create: jest.fn().mockResolvedValue(undefined) },
      auditLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      { verify: jest.fn().mockReturnValue(true) } as unknown as PasswordService,
      {} as MailService,
      {} as SecretEncryptionService,
      {} as GuestIdentityService,
    );
  });

  it("binds a resort session to the user's only active resort membership", async () => {
    const result = await service.login("staff@example.test", "password", undefined, "resort");

    expect(result).toEqual(
      expect.objectContaining({
        userId: user.id,
        resortId: "11111111-1111-4111-8111-111111111111",
        scope: "resort",
      }),
    );
    expect(prisma.userSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: user.id,
          resortId: "11111111-1111-4111-8111-111111111111",
        }),
      }),
    );
  });

  it("requires a user with multiple memberships to select one of their resorts", async () => {
    prisma.resortStaff.findMany.mockResolvedValue([
      {
        resortId: "11111111-1111-4111-8111-111111111111",
        resort: { name: "Resort A" },
      },
      {
        resortId: "22222222-2222-4222-8222-222222222222",
        resort: { name: "Resort B" },
      },
    ]);

    await expect(
      service.login("staff@example.test", "password", undefined, "resort"),
    ).resolves.toEqual({
      requiresResortSelection: true,
      resorts: [
        { id: "11111111-1111-4111-8111-111111111111", name: "Resort A" },
        { id: "22222222-2222-4222-8222-222222222222", name: "Resort B" },
      ],
    });
    expect(prisma.userSession.create).not.toHaveBeenCalled();
  });

  it("rejects a selected resort where the user has no active membership", async () => {
    prisma.resortStaff.findUnique.mockResolvedValue(null);

    await expect(
      service.login(
        "staff@example.test",
        "password",
        "22222222-2222-4222-8222-222222222222",
        "resort",
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.userSession.create).not.toHaveBeenCalled();
  });
});
