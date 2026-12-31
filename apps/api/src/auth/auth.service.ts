import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { authenticator } from "otplib";
import { PrismaService } from "../common/database/prisma.service";
import { MailService } from "./mail.service";
import { GuestIdentityService } from "../crm/guest-identity.service";
import { PasswordService } from "./password.service";
import { SecretEncryptionService } from "./secret-encryption.service";

export type LoginResortSelection = {
  requiresResortSelection: true;
  resorts: Array<{ id: string; name: string }>;
};

export type LoginResult =
  | LoginResortSelection
  | {
      token: string;
      userId: string;
      resortId?: string;
      scope: string;
      expiresAt: Date;
    };

const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000;
const TOKEN_LIFETIME_MS = 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly mail: MailService,
    private readonly encryption: SecretEncryptionService,
    private readonly guestIdentities: GuestIdentityService,
  ) {}

  async login(
    email: string,
    password: string,
    resortId: string | undefined,
    scope: "platform" | "resort" | "guest",
    ipAddress?: string,
    userAgent?: string,
    mfaCode?: string,
  ): Promise<LoginResult> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password || password.length > 256 || !this.validScope(scope)) {
      throw new BadRequestException("email, password and scope are required");
    }
    if (scope === "guest" && !this.isUuid(resortId)) {
      throw new BadRequestException("A valid resort_id is required");
    }
    if (scope === "resort" && resortId && !this.isUuid(resortId)) {
      throw new BadRequestException("A valid resort_id is required");
    }
    if (scope === "platform" && resortId) {
      throw new BadRequestException("Platform login must not specify a resort");
    }
    let activeResortId = resortId;
    let resortChoices: Array<{ id: string; name: string }> = [];

    const windowStart = new Date(Date.now() - 15 * 60 * 1000);
    const failures = await this.prisma.loginHistory.count({
      where: {
        email: normalizedEmail,
        ipAddress: ipAddress ?? null,
        success: false,
        createdAt: { gte: windowStart },
      },
    });
    if (failures >= MAX_FAILED_LOGINS) {
      throw new HttpException("Too many login attempts", 429);
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    let accessAllowed = Boolean(
      user &&
      user.status === "active" &&
      !user.deletedAt &&
      this.passwords.verify(user.passwordHash, password),
    );

    if (accessAllowed && user) {
      if (scope === "resort") {
        if (!activeResortId) {
          const memberships = await this.prisma.resortStaff.findMany({
            where: {
              userId: user.id,
              status: "active",
              deletedAt: null,
              resort: { status: "active", deletedAt: null },
            },
            select: { resortId: true, resort: { select: { name: true } } },
            orderBy: { createdAt: "asc" },
          });
          if (memberships.length === 1) {
            activeResortId = memberships[0].resortId;
          } else if (memberships.length > 1) {
            resortChoices = memberships.map(({ resortId: id, resort }) => ({
              id,
              name: resort.name,
            }));
          } else {
            accessAllowed = false;
          }
        }
        if (activeResortId) {
          const staff = await this.prisma.resortStaff.findUnique({
            where: {
              resortId_userId: { resortId: activeResortId, userId: user.id },
            },
            include: { resort: true },
          });
          accessAllowed = Boolean(
            staff &&
            staff.status === "active" &&
            !staff.deletedAt &&
            staff.resort.status === "active" &&
            !staff.resort.deletedAt,
          );
        }
      } else if (scope === "guest") {
        const guest = await this.prisma.guest.findFirst({
          where: {
            userId: user.id,
            resortId,
            status: "active",
            deletedAt: null,
            resort: { status: "active", deletedAt: null },
          },
          select: { id: true },
        });
        accessAllowed = Boolean(guest);
      } else {
        const platformRole = await this.prisma.platformUserRole.findFirst({
          where: {
            userId: user.id,
            status: "active",
            role: { code: { in: ["super_admin", "platform_support"] } },
          },
          select: { id: true },
        });
        accessAllowed = Boolean(platformRole);
      }
    }

    if (!accessAllowed || !user) {
      await this.recordLogin({
        userId: user?.id,
        resortId: activeResortId,
        email: normalizedEmail,
        success: false,
        reason: "invalid_credentials_or_membership",
        ipAddress,
        userAgent,
      });
      throw new UnauthorizedException("Invalid credentials or access");
    }

    if (!user.emailVerifiedAt) {
      await this.recordLogin({
        userId: user.id,
        resortId: activeResortId,
        email: normalizedEmail,
        success: false,
        reason: "email_not_verified",
        ipAddress,
        userAgent,
      });
      throw new UnauthorizedException("Email address is not verified");
    }

    if (user.mfaEnabled) {
      if (!mfaCode) {
        throw new UnauthorizedException("MFA code required");
      }
      const secret = this.encryption.decrypt(user.mfaSecretEncrypted ?? "");
      if (!authenticator.check(mfaCode, secret)) {
        await this.recordLogin({
          userId: user.id,
          resortId: activeResortId,
          email: normalizedEmail,
          success: false,
          reason: "invalid_mfa",
          ipAddress,
          userAgent,
        });
        throw new UnauthorizedException("Invalid MFA code");
      }
    }

    if (resortChoices.length > 1) {
      return { requiresResortSelection: true, resorts: resortChoices };
    }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
    await this.prisma.userSession.create({
      data: {
        resortId: scope === "platform" ? null : activeResortId,
        userId: user.id,
        tokenHash: this.hashToken(token),
        scope,
        status: "active",
        mfaVerified: user.mfaEnabled,
        expiresAt,
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
      },
    });

    await this.recordLogin({
      userId: user.id,
      resortId: activeResortId,
      email: normalizedEmail,
      success: true,
      ipAddress,
      userAgent,
    });
    await this.audit({
      resortId: activeResortId,
      actorUserId: user.id,
      action: "auth.login",
      entityType: "user_session",
      entityId: user.id,
      afterData: { scope },
      ipAddress,
      userAgent,
    });

    return {
      token,
      userId: user.id,
      resortId: activeResortId,
      scope,
      expiresAt,
    };
  }

  async logout(token: string): Promise<void> {
    const tokenHash = this.hashToken(token);
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash },
    });
    if (!session) return;
    await this.prisma.userSession.update({
      where: { id: session.id },
      data: { status: "revoked", revokedAt: new Date() },
    });
    await this.audit({
      resortId: session.resortId ?? undefined,
      actorUserId: session.userId,
      action: "auth.logout",
      entityType: "user_session",
      entityId: session.id,
    });
  }

  async requestPasswordReset(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (!user || user.status !== "active" || user.deletedAt) return;

    const token = randomBytes(32).toString("base64url");
    await this.prisma.passwordResetToken.updateMany({
      where: { userId: user.id, status: "pending" },
      data: { status: "revoked" },
    });
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(token),
        expiresAt: new Date(Date.now() + TOKEN_LIFETIME_MS),
      },
    });
    await this.mail.sendPasswordReset(user.email, token);
  }

  async resetPassword(token: string, password: string): Promise<void> {
    this.validatePassword(password);
    const tokenHash = this.hashToken(token);
    const reset = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (
      !reset ||
      reset.status !== "pending" ||
      reset.usedAt ||
      reset.expiresAt <= new Date() ||
      reset.user.status !== "active" ||
      reset.user.deletedAt
    ) {
      throw new BadRequestException("Invalid or expired reset token");
    }

    await this.prisma.$transaction(
      async (tx) => {
        const claimed = await tx.passwordResetToken.updateMany({
          where: {
            id: reset.id,
            status: "pending",
            usedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { status: "used", usedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new BadRequestException("Invalid or expired reset token");
        }
        await tx.user.update({
          where: { id: reset.userId },
          data: {
            passwordHash: this.passwords.hash(password),
            passwordChangedAt: new Date(),
          },
        });
        await tx.userSession.updateMany({
          where: { userId: reset.userId, status: "active" },
          data: { status: "revoked", revokedAt: new Date() },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await this.audit({
      actorUserId: reset.userId,
      action: "auth.password_reset",
      entityType: "user",
      entityId: reset.userId,
    });
  }

  async requestEmailVerification(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== "active") {
      throw new UnauthorizedException("User is inactive");
    }
    if (user.emailVerifiedAt) return;

    const token = randomBytes(32).toString("base64url");
    await this.prisma.emailVerificationToken.updateMany({
      where: { userId, status: "pending" },
      data: { status: "revoked" },
    });
    await this.prisma.emailVerificationToken.create({
      data: {
        userId,
        tokenHash: this.hashToken(token),
        expiresAt: new Date(Date.now() + TOKEN_LIFETIME_MS),
      },
    });
    await this.mail.sendEmailVerification(user.email, token);
  }

  async requestEmailVerificationByEmail(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user || user.status !== "active" || user.deletedAt || user.emailVerifiedAt) return;
    await this.requestEmailVerification(user.id);
  }

  async registerGuest(
    resortId: string,
    email: string,
    password: string,
    firstName: string,
    lastName: string,
  ): Promise<{ accepted: true }> {
    this.validatePassword(password);
    const normalizedEmail = email.trim().toLowerCase();
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, status: "active", deletedAt: null },
      select: { id: true },
    });
    if (!resort) throw new BadRequestException("Resort is unavailable");
    if (await this.prisma.user.findUnique({ where: { email: normalizedEmail } })) {
      throw new BadRequestException("An account already exists for this email");
    }

    const guestRole = await this.prisma.role.findUnique({
      where: { code: "guest_account" },
      select: { id: true, status: true },
    });
    if (!guestRole || guestRole.status !== "active") {
      throw new BadRequestException("Guest registration is not configured");
    }

    const user = await this.prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash: this.passwords.hash(password),
          displayName: `${firstName.trim()} ${lastName.trim()}`.trim(),
          status: "active",
        },
      });
      await tx.guest.create({
        data: {
          resortId,
          userId: createdUser.id,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: normalizedEmail,
          source: "guest_registration",
          status: "active",
        },
      });
      await tx.userRole.create({
        data: {
          resortId,
          userId: createdUser.id,
          roleId: guestRole.id,
          status: "active",
        },
      });
      return createdUser;
    });

    const token = randomBytes(32).toString("base64url");
    await this.prisma.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(token),
        expiresAt: new Date(Date.now() + TOKEN_LIFETIME_MS),
      },
    });
    await this.mail.sendEmailVerification(user.email, token);
    return { accepted: true };
  }

  async verifyEmail(token: string): Promise<void> {
    const verification = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: this.hashToken(token) },
    });
    if (
      !verification ||
      verification.status !== "pending" ||
      verification.usedAt ||
      verification.expiresAt <= new Date()
    ) {
      throw new BadRequestException("Invalid or expired verification token");
    }

    await this.prisma.$transaction(
      async (tx) => {
        const claimed = await tx.emailVerificationToken.updateMany({
          where: {
            id: verification.id,
            status: "pending",
            usedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { status: "used", usedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new BadRequestException("Invalid or expired verification token");
        }
        await tx.user.update({
          where: { id: verification.userId },
          data: { emailVerifiedAt: new Date() },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async profile(userId: string): Promise<{
    id: string;
    email: string;
    displayName: string | null;
    emailVerified: boolean;
    mfaEnabled: boolean;
    status: string;
  }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== "active" || user.deletedAt) {
      throw new UnauthorizedException("User is inactive");
    }
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      emailVerified: Boolean(user.emailVerifiedAt),
      mfaEnabled: user.mfaEnabled,
      status: user.status,
    };
  }

  async updateProfile(
    userId: string,
    displayName: string,
  ): Promise<{ displayName: string | null }> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { displayName: displayName.trim() || null },
      select: { displayName: true },
    });
    await this.audit({
      actorUserId: userId,
      action: "auth.profile_updated",
      entityType: "user",
      entityId: userId,
    });
    return user;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    this.validatePassword(newPassword);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !this.passwords.verify(user.passwordHash, currentPassword)) {
      throw new UnauthorizedException("Current password is incorrect");
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          passwordHash: this.passwords.hash(newPassword),
          passwordChangedAt: new Date(),
        },
      }),
      this.prisma.userSession.updateMany({
        where: { userId, status: "active" },
        data: { status: "revoked", revokedAt: new Date() },
      }),
    ]);
    await this.audit({
      actorUserId: userId,
      action: "auth.password_changed",
      entityType: "user",
      entityId: userId,
    });
  }

  async setupMfa(userId: string): Promise<{ secret: string; uri: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== "active") {
      throw new UnauthorizedException("User is inactive");
    }
    if (user.mfaEnabled) {
      throw new BadRequestException("Disable MFA before setting up a replacement");
    }
    const secret = authenticator.generateSecret();
    const encryptedSecret = this.encryption.encrypt(secret);
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecretEncrypted: encryptedSecret, mfaEnabled: false },
    });
    const uri = authenticator.keyuri(user.email, "Castouri ResortOS", secret);
    return { secret, uri };
  }

  async enableMfa(userId: string, code: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaSecretEncrypted) {
      throw new BadRequestException("Set up MFA first");
    }
    const secret = this.encryption.decrypt(user.mfaSecretEncrypted);
    if (!authenticator.check(code, secret)) {
      throw new BadRequestException("Invalid MFA code");
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEnabled: true },
    });
    await this.audit({
      actorUserId: userId,
      action: "auth.mfa_enabled",
      entityType: "user",
      entityId: userId,
    });
  }

  async disableMfa(userId: string, password: string, code: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (
      !user ||
      !user.mfaEnabled ||
      !user.mfaSecretEncrypted ||
      !this.passwords.verify(user.passwordHash, password) ||
      !authenticator.check(code, this.encryption.decrypt(user.mfaSecretEncrypted))
    ) {
      throw new UnauthorizedException("Password or MFA code is incorrect");
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEnabled: false, mfaSecretEncrypted: null },
    });
    await this.audit({
      actorUserId: userId,
      action: "auth.mfa_disabled",
      entityType: "user",
      entityId: userId,
    });
  }

  async sessions(userId: string, currentToken: string) {
    return this.prisma.userSession
      .findMany({
        where: { userId, status: "active", expiresAt: { gt: new Date() } },
        select: {
          id: true,
          resortId: true,
          scope: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          lastSeenAt: true,
          expiresAt: true,
          tokenHash: true,
        },
        orderBy: { createdAt: "desc" },
      })
      .then((sessions) =>
        sessions.map(({ tokenHash, ...session }) => ({
          ...session,
          current: tokenHash === this.hashToken(currentToken),
        })),
      );
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const result = await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, status: "active" },
      data: { status: "revoked", revokedAt: new Date() },
    });
    if (result.count !== 1) {
      throw new ForbiddenException("Session not found");
    }
  }

  async loginHistory(userId: string) {
    return this.prisma.loginHistory.findMany({
      where: { userId },
      select: {
        id: true,
        email: true,
        success: true,
        reason: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  async inviteStaff(
    actorUserId: string,
    resortId: string,
    email: string,
    roleCode: string,
  ): Promise<{ invitationId: string; expiresAt: Date }> {
    const targetRole = await this.prisma.role.findUnique({
      where: { code: roleCode },
    });
    if (!targetRole || targetRole.status !== "active") {
      throw new BadRequestException("Unknown role");
    }

    const actorRoles = await this.prisma.userRole.findMany({
      where: {
        resortId,
        userId: actorUserId,
        status: "active",
        role: { status: "active" },
      },
      include: { role: true },
    });
    if (
      !this.canAssignRole(
        actorRoles.map(({ role }) => role.code),
        [roleCode],
      )
    ) {
      throw new ForbiddenException("Cannot assign requested role");
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existingUser) {
      const membership = await this.prisma.resortStaff.findUnique({
        where: {
          resortId_userId: { resortId, userId: existingUser.id },
        },
      });
      if (membership?.status === "active") {
        throw new BadRequestException("User already belongs to this resort");
      }
    }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invitation = await this.prisma.resortInvitation.create({
      data: {
        resortId,
        email: normalizedEmail,
        roleId: targetRole.id,
        invitedById: actorUserId,
        tokenHash: this.hashToken(token),
        expiresAt,
      },
    });
    try {
      await this.mail.sendInvitation(normalizedEmail, token);
    } catch (error) {
      await this.prisma.resortInvitation.update({
        where: { id: invitation.id },
        data: { status: "failed" },
      });
      throw error;
    }
    await this.audit({
      resortId,
      actorUserId,
      action: "staff.invited",
      entityType: "resort_invitation",
      entityId: invitation.id,
      afterData: { email: normalizedEmail, roleCode },
    });
    return { invitationId: invitation.id, expiresAt };
  }

  async acceptInvitation(token: string, password: string, displayName: string): Promise<void> {
    this.validatePassword(password);
    const invitation = await this.prisma.resortInvitation.findUnique({
      where: { tokenHash: this.hashToken(token) },
    });
    if (!invitation || invitation.status !== "pending" || invitation.expiresAt <= new Date()) {
      throw new BadRequestException("Invalid or expired invitation");
    }

    const normalizedEmail = invitation.email.trim().toLowerCase();
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.resortInvitation.updateMany({
        where: {
          id: invitation.id,
          status: "pending",
          expiresAt: { gt: new Date() },
        },
        data: { status: "accepted", acceptedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException("Invalid or expired invitation");
      }

      const existingUser = await tx.user.findUnique({
        where: { email: normalizedEmail },
      });
      if (existingUser) {
        if (existingUser.status !== "active" || existingUser.deletedAt) {
          throw new BadRequestException("This account cannot accept the invitation");
        }
        if (!this.passwords.verify(existingUser.passwordHash, password)) {
          throw new UnauthorizedException("Invalid credentials for existing account");
        }
      }
      const user =
        existingUser ??
        (await tx.user.create({
          data: {
            email: normalizedEmail,
            passwordHash: this.passwords.hash(password),
            displayName: displayName.trim(),
            status: "active",
            emailVerifiedAt: new Date(),
          },
        }));

      await tx.resortStaff.upsert({
        where: {
          resortId_userId: { resortId: invitation.resortId, userId: user.id },
        },
        update: { status: "active", deletedAt: null },
        create: {
          resortId: invitation.resortId,
          userId: user.id,
          status: "active",
        },
      });
      await tx.userRole.upsert({
        where: {
          resortId_userId_roleId: {
            resortId: invitation.resortId,
            userId: user.id,
            roleId: invitation.roleId,
          },
        },
        update: { status: "active" },
        create: {
          resortId: invitation.resortId,
          userId: user.id,
          roleId: invitation.roleId,
          status: "active",
        },
      });
      await tx.resortInvitation.update({
        where: { id: invitation.id },
        data: { acceptedById: user.id },
      });
      await tx.auditLog.create({
        data: {
          resortId: invitation.resortId,
          actorUserId: user.id,
          action: "staff.invitation_accepted",
          entityType: "resort_invitation",
          entityId: invitation.id,
        },
      });
    });
  }

  async staff(resortId: string) {
    return this.prisma.resortStaff.findMany({
      where: { resortId, deletedAt: null },
      include: {
        user: { select: { id: true, email: true, displayName: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async guestProfile(resortId: string, userId: string) {
    const guest = await this.prisma.guest.findFirst({
      where: {
        resortId,
        userId,
        status: "active",
        deletedAt: null,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        status: true,
      },
    });
    if (!guest) throw new ForbiddenException("Guest profile not found");
    return guest;
  }

  async updateGuestProfile(
    resortId: string,
    userId: string,
    firstName: string,
    lastName: string,
    phone?: string,
  ) {
    const guest = await this.prisma.guest.findFirst({
      where: { resortId, userId, status: "active", deletedAt: null },
      select: { id: true, email: true, country: true, preferredLanguage: true },
    });
    if (!guest) throw new ForbiddenException("Guest profile not found");
    return this.prisma.$transaction(async (tx) => {
      const updated = await this.guestIdentities.upsert(
        tx,
        resortId,
        {
          guestId: guest.id,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: guest.email,
          phone: phone?.trim() || null,
          phoneProvided: true,
          country: guest.country,
          preferredLanguage: guest.preferredLanguage,
        },
        "guest_profile",
      );
      return {
        id: updated.id,
        firstName: updated.firstName,
        lastName: updated.lastName,
        email: updated.email,
        phone: updated.phone,
      };
    });
  }

  async guestBookings(resortId: string, userId: string) {
    return this.prisma.booking.findMany({
      where: {
        resortId,
        deletedAt: null,
        guest: { userId, deletedAt: null },
      },
      select: {
        id: true,
        reference: true,
        status: true,
        paymentStatus: true,
        currency: true,
        total: true,
        checkIn: true,
        checkOut: true,
      },
      orderBy: { checkIn: "desc" },
    });
  }

  async setStaffStatus(
    actorUserId: string,
    resortId: string,
    staffUserId: string,
    status: "active" | "inactive",
  ): Promise<void> {
    if (actorUserId === staffUserId) {
      throw new ForbiddenException("You cannot deactivate your own membership");
    }
    const target = await this.prisma.resortStaff.findUnique({
      where: {
        resortId_userId: { resortId, userId: staffUserId },
      },
      include: {
        user: {
          include: {
            userRoles: {
              where: { resortId, status: "active" },
              include: { role: true },
            },
          },
        },
      },
    });
    if (!target) throw new BadRequestException("Staff member not found");

    const actorRoles = await this.prisma.userRole.findMany({
      where: { resortId, userId: actorUserId, status: "active" },
      include: { role: true },
    });
    if (
      !this.canAssignRole(
        actorRoles.map(({ role }) => role.code),
        target.user.userRoles.map(({ role }) => role.code),
      )
    ) {
      throw new ForbiddenException("Cannot change this staff member");
    }

    await this.prisma.$transaction([
      this.prisma.resortStaff.update({
        where: { id: target.id },
        data: {
          status,
          ...(status === "inactive" ? { deletedAt: new Date() } : { deletedAt: null }),
        },
      }),
      ...(status === "inactive"
        ? [
            this.prisma.userSession.updateMany({
              where: { userId: staffUserId, resortId, status: "active" },
              data: { status: "revoked", revokedAt: new Date() },
            }),
          ]
        : []),
    ]);
    await this.audit({
      resortId,
      actorUserId,
      action: `staff.${status}`,
      entityType: "resort_staff",
      entityId: target.id,
      afterData: { status },
    });
  }

  async platformRoles() {
    return this.prisma.role.findMany({
      where: {
        status: "active",
        code: { in: ["super_admin", "platform_support"] },
      },
      select: {
        code: true,
        name: true,
        permissions: {
          where: { permission: { status: "active" } },
          select: { permission: { select: { code: true, name: true } } },
        },
      },
      orderBy: { name: "asc" },
    });
  }

  async platformUsers() {
    return this.prisma.user.findMany({
      where: { deletedAt: null, platformRoles: { some: { status: "active" } } },
      select: {
        id: true,
        email: true,
        displayName: true,
        status: true,
        platformRoles: {
          where: { status: "active", role: { status: "active" } },
          select: { role: { select: { code: true, name: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async createPlatformUser(
    actorUserId: string,
    email: string,
    displayName: string | undefined,
    roleCodes: string[],
  ): Promise<{ id: string; email: string; displayName: string | null; roleCodes: string[] }> {
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new BadRequestException("A valid platform user email is required");
    }
    const normalizedName = displayName?.trim() || null;
    if (normalizedName && normalizedName.length > 160) {
      throw new BadRequestException("Display name must be at most 160 characters");
    }
    const uniqueRoleCodes = [...new Set(roleCodes)];
    if (!uniqueRoleCodes.length) {
      throw new BadRequestException("At least one platform role is required");
    }
    const allowedCodes = new Set(["super_admin", "platform_support"]);
    if (uniqueRoleCodes.some((code) => !allowedCodes.has(code))) {
      throw new BadRequestException("Unknown platform role");
    }
    const roles = await this.prisma.role.findMany({
      where: { code: { in: uniqueRoleCodes }, status: "active" },
      select: { id: true, code: true },
    });
    if (roles.length !== uniqueRoleCodes.length) {
      throw new BadRequestException("Unknown or inactive platform role");
    }
    if (await this.prisma.user.findUnique({ where: { email: normalizedEmail } })) {
      throw new BadRequestException("An account already exists for this email");
    }

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          displayName: normalizedName,
          passwordHash: this.passwords.hash(randomBytes(48).toString("base64url")),
          status: "active",
        },
        select: { id: true, email: true, displayName: true },
      });
      await tx.platformUserRole.createMany({
        data: roles.map((role) => ({
          userId: created.id,
          roleId: role.id,
          status: "active",
        })),
      });
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: "platform.user_created",
          entityType: "user",
          entityId: created.id,
          afterData: { email: normalizedEmail, roleCodes: uniqueRoleCodes },
        },
      });
      return created;
    });

    try {
      await this.requestEmailVerification(user.id);
      await this.requestPasswordReset(normalizedEmail);
    } catch (error) {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { status: "inactive" },
        });
        await tx.platformUserRole.updateMany({
          where: { userId: user.id, status: "active" },
          data: { status: "inactive" },
        });
        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, status: "pending" },
          data: { status: "revoked" },
        });
        await tx.auditLog.create({
          data: {
            actorUserId,
            action: "platform.user_invitation_failed",
            entityType: "user",
            entityId: user.id,
            afterData: { reason: "password_reset_email_failed" },
          },
        });
      });
      throw error;
    }
    return { ...user, roleCodes: uniqueRoleCodes };
  }

  async setPlatformRoles(
    actorUserId: string,
    targetUserId: string,
    roleCodes: string[],
  ): Promise<{ userId: string; roleCodes: string[] }> {
    const allowedCodes = new Set(["super_admin", "platform_support"]);
    const uniqueRoleCodes = [...new Set(roleCodes)];
    if (uniqueRoleCodes.some((code) => !allowedCodes.has(code))) {
      throw new BadRequestException("Unknown platform role");
    }

    const roles = await this.prisma.role.findMany({
      where: { code: { in: uniqueRoleCodes }, status: "active" },
      select: { id: true, code: true },
    });
    if (roles.length !== uniqueRoleCodes.length) {
      throw new BadRequestException("Unknown or inactive platform role");
    }

    await this.prisma.$transaction(
      async (tx) => {
        const target = await tx.user.findUnique({
          where: { id: targetUserId },
          select: { id: true, status: true, deletedAt: true },
        });
        if (!target || target.status !== "active" || target.deletedAt) {
          throw new BadRequestException("Active platform user not found");
        }

        const existingSuperAdmin = await tx.platformUserRole.findFirst({
          where: {
            userId: targetUserId,
            status: "active",
            role: { code: "super_admin", status: "active" },
          },
          select: { status: true },
        });
        if (existingSuperAdmin?.status === "active" && !uniqueRoleCodes.includes("super_admin")) {
          const activeSuperAdmins = await tx.platformUserRole.count({
            where: {
              status: "active",
              role: { code: "super_admin", status: "active" },
            },
          });
          if (activeSuperAdmins <= 1) {
            throw new ForbiddenException("The last Super Admin cannot be removed");
          }
        }

        await tx.platformUserRole.updateMany({
          where: { userId: targetUserId, status: "active" },
          data: { status: "inactive" },
        });
        for (const role of roles) {
          await tx.platformUserRole.upsert({
            where: {
              userId_roleId: { userId: targetUserId, roleId: role.id },
            },
            update: { status: "active" },
            create: {
              userId: targetUserId,
              roleId: role.id,
              status: "active",
            },
          });
        }
        await tx.auditLog.create({
          data: {
            actorUserId,
            action: "platform.user_roles_updated",
            entityType: "user",
            entityId: targetUserId,
            afterData: { roleCodes: uniqueRoleCodes },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    return { userId: targetUserId, roleCodes: uniqueRoleCodes };
  }

  private canAssignRole(actorRoles: string[], targetRoles: string[]): boolean {
    const hierarchy: Record<string, number> = {
      resort_owner: 100,
      general_manager: 80,
      reservation_manager: 60,
      receptionist: 40,
      accountant: 40,
      marketing_manager: 40,
      housekeeping_staff: 20,
      maintenance_staff: 20,
      guest_account: 0,
    };
    const actorLevels = actorRoles
      .map((role) => hierarchy[role])
      .filter((level): level is number => level !== undefined);
    const targetLevels = targetRoles
      .map((role) => hierarchy[role])
      .filter((level): level is number => level !== undefined);
    if (actorLevels.length === 0) return false;
    const actorLevel = Math.max(...actorLevels);
    const targetLevel = targetLevels.length === 0 ? 0 : Math.max(...targetLevels);
    return actorLevel > targetLevel;
  }

  private async recordLogin(data: {
    userId?: string;
    resortId?: string;
    email: string;
    success: boolean;
    reason?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    await this.prisma.loginHistory.create({
      data: {
        userId: data.userId,
        resortId: data.resortId,
        email: data.email,
        success: data.success,
        reason: data.reason,
        ipAddress: data.ipAddress,
        userAgent: data.userAgent,
      },
    });
  }

  private async audit(data: {
    resortId?: string;
    actorUserId?: string;
    action: string;
    entityType: string;
    entityId: string;
    beforeData?: object;
    afterData?: object;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        resortId: data.resortId,
        actorUserId: data.actorUserId,
        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId,
        beforeData: data.beforeData,
        afterData: data.afterData,
        ipAddress: data.ipAddress,
        userAgent: data.userAgent,
      },
    });
  }

  private validatePassword(password: string): void {
    if (
      password.length < 12 ||
      password.length > 256 ||
      !/[a-z]/.test(password) ||
      !/[A-Z]/.test(password) ||
      !/\d/.test(password)
    ) {
      throw new BadRequestException(
        "Password must be 12 to 256 characters and include upper/lowercase letters and a number",
      );
    }
  }

  private hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private validScope(value: string): value is "platform" | "resort" | "guest" {
    return ["platform", "resort", "guest"].includes(value);
  }

  private isUuid(value?: string): value is string {
    return Boolean(
      value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
    );
  }
}
