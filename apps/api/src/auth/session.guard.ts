import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { createHash, timingSafeEqual } from "node:crypto";
import { Request, Response } from "express";
import { PrismaService } from "../common/database/prisma.service";
import { AuthorizationService } from "./authorization.service";

export type AuthenticatedRequest = Request & {
  auth?: {
    userId: string;
    resortId?: string;
    scope: "platform" | "resort" | "guest";
    sessionToken: string;
    roles: string[];
    permissions: string[];
  };
};

const ALLOW_EXPIRED_SUBSCRIPTION = "allow_expired_subscription";
export const AllowExpiredSubscription = () => SetMetadata(ALLOW_EXPIRED_SUBSCRIPTION, true);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.readSessionCookie(request);
    if (!token) {
      throw new UnauthorizedException("Session required");
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !session ||
      session.status !== "active" ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== "active" ||
      session.user.deletedAt ||
      (session.scope !== "platform" && !session.resortId)
    ) {
      throw new UnauthorizedException("Invalid or expired session");
    }

    const membership =
      session.resortId && session.scope !== "guest"
        ? await this.prisma.resortStaff.findUnique({
            where: {
              resortId_userId: {
                resortId: session.resortId,
                userId: session.userId,
              },
            },
            include: { resort: true },
          })
        : null;

    if (
      session.scope === "resort" &&
      (!membership || membership.status !== "active" || membership.resort.status !== "active")
    ) {
      throw new UnauthorizedException("Resort membership is inactive");
    }
    if ((session.scope === "resort" || session.scope === "guest") && session.resortId) {
      const subscription = await this.prisma.subscription.findFirst({
        where: { resortId: session.resortId, deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { status: true, endsAt: true, trialEndsAt: true, currentPeriodEnd: true },
      });
      const now = new Date();
      const allowExpiredSubscription =
        session.scope === "resort" &&
        this.reflector.getAllAndOverride<boolean>(ALLOW_EXPIRED_SUBSCRIPTION, [
          context.getHandler(),
          context.getClass(),
        ]);
      if (
        !allowExpiredSubscription &&
        subscription &&
        (!["active", "trialing"].includes(subscription.status) ||
          (subscription.endsAt !== null && subscription.endsAt <= now) ||
          (subscription.currentPeriodEnd !== null && subscription.currentPeriodEnd <= now) ||
          (subscription.status === "trialing" &&
            (subscription.trialEndsAt === null || subscription.trialEndsAt <= now)))
      ) {
        throw new UnauthorizedException("Resort subscription is inactive or expired");
      }
    }
    if (session.scope === "guest" && session.resortId) {
      const guest = await this.prisma.guest.findFirst({
        where: {
          userId: session.userId,
          resortId: session.resortId,
          status: "active",
          deletedAt: null,
          resort: { status: "active", deletedAt: null },
        },
        select: { id: true },
      });
      if (!guest) throw new UnauthorizedException("Guest account is inactive");
    }

    const csrfCookie = this.readCookie(request, "castouri_csrf");
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      const csrfHeader = request.headers["x-csrf-token"];
      if (
        !csrfCookie ||
        typeof csrfHeader !== "string" ||
        csrfCookie.length !== csrfHeader.length ||
        !timingSafeEqual(Buffer.from(csrfCookie), Buffer.from(csrfHeader))
      ) {
        throw new UnauthorizedException("CSRF validation failed");
      }
    }

    const authorization = await this.authorization.forSession(
      session.userId,
      session.scope as "platform" | "resort" | "guest",
      session.resortId ?? undefined,
    );
    request.auth = {
      userId: session.userId,
      resortId: session.resortId ?? undefined,
      scope: session.scope as "platform" | "resort" | "guest",
      sessionToken: token,
      ...authorization,
    };
    if (csrfCookie) {
      context.switchToHttp().getResponse<Response>().setHeader("X-CSRF-Token", csrfCookie);
    }
    return true;
  }

  private readSessionCookie(request: Request): string | undefined {
    const cookieHeader = request.headers.cookie;
    if (!cookieHeader) {
      return undefined;
    }

    return this.readCookie(request, "castouri_session");
  }

  private readCookie(request: Request, name: string): string | undefined {
    const cookieHeader = request.headers.cookie;
    if (!cookieHeader) return undefined;
    const cookie = cookieHeader
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`));
    if (!cookie) {
      return undefined;
    }

    try {
      return decodeURIComponent(cookie.slice(`${name}=`.length));
    } catch (error) {
      if (error instanceof URIError) return undefined;
      throw error;
    }
  }
}
