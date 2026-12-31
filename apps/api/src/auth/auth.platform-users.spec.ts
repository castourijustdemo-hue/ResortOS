import { BadRequestException } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { PrismaService } from "../common/database/prisma.service";
import { PasswordService } from "./password.service";
import { MailService } from "./mail.service";
import { SecretEncryptionService } from "./secret-encryption.service";
import { GuestIdentityService } from "../crm/guest-identity.service";

describe("AuthService platform user provisioning", () => {
  const user = {
    id: "new-user-id",
    email: "new.admin@example.com",
    displayName: "New Admin",
    status: "active",
    deletedAt: null,
    emailVerifiedAt: null,
  };
  let service: AuthService;
  let prisma: Record<string, any>;
  let tx: Record<string, any>;
  let mail: { sendEmailVerification: jest.Mock; sendPasswordReset: jest.Mock };

  beforeEach(() => {
    tx = {
      user: { create: jest.fn().mockResolvedValue(user), update: jest.fn() },
      platformUserRole: {
        createMany: jest.fn(),
        updateMany: jest.fn(),
      },
      auditLog: { create: jest.fn() },
      emailVerificationToken: { updateMany: jest.fn(), create: jest.fn() },
      passwordResetToken: { updateMany: jest.fn(), create: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn(async (callback: (transaction: Record<string, any>) => unknown) =>
        callback(tx),
      ),
      role: {
        findMany: jest.fn().mockResolvedValue([{ id: "support-role", code: "platform_support" }]),
      },
      user: {
        findUnique: jest.fn().mockResolvedValueOnce(null).mockResolvedValue(user),
      },
      emailVerificationToken: { updateMany: jest.fn(), create: jest.fn() },
      passwordResetToken: { updateMany: jest.fn(), create: jest.fn() },
    };
    mail = {
      sendEmailVerification: jest.fn().mockResolvedValue(undefined),
      sendPasswordReset: jest.fn().mockResolvedValue(undefined),
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      { hash: jest.fn().mockReturnValue("hashed-random-password") } as unknown as PasswordService,
      mail as unknown as MailService,
      {} as SecretEncryptionService,
      {} as GuestIdentityService,
    );
  });

  it("creates a role-scoped account and emails verification and password setup", async () => {
    tx.user.create.mockResolvedValue({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
    });

    const result = await service.createPlatformUser(
      "actor-id",
      " NEW.ADMIN@EXAMPLE.COM ",
      " New Admin ",
      ["platform_support"],
    );

    expect(result).toEqual({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      roleCodes: ["platform_support"],
    });
    expect(tx.platformUserRole.createMany).toHaveBeenCalledWith({
      data: [{ userId: user.id, roleId: "support-role", status: "active" }],
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "platform.user_created" }),
      }),
    );
    expect(prisma.emailVerificationToken.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: user.id }) }),
    );
    expect(prisma.passwordResetToken.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: user.id }) }),
    );
    expect(mail.sendEmailVerification).toHaveBeenCalledWith(user.email, expect.any(String));
    expect(mail.sendPasswordReset).toHaveBeenCalledWith(user.email, expect.any(String));
  });

  it("rejects resort roles before creating a platform account", async () => {
    await expect(
      service.createPlatformUser("actor-id", user.email, user.displayName, ["resort_owner"]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.create).not.toHaveBeenCalled();
  });
});
