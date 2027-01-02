import {
  Body,
  BadRequestException,
  ForbiddenException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { AuthService } from "./auth.service";
import { AllowExpiredSubscription, AuthenticatedRequest, SessionGuard } from "./session.guard";
import { RequirePermission, PermissionGuard } from "./permission.guard";
import { AuthorizationService } from "./authorization.service";
import { ThrottlerGuard } from "@nestjs/throttler";

type LoginBody = {
  email?: string;
  password?: string;
  resort_id?: string;
  scope?: "platform" | "resort" | "guest";
  mfa_code?: string;
};

@ApiTags("authentication")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly authorization: AuthorizationService,
  ) {}

  @Post("login")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Create a scoped server-side session" })
  async login(
    @Body() body: LoginBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<
    | {
        userId: string;
        resortId?: string;
        scope: string;
        roles: string[];
        permissions: string[];
        expiresAt: string;
      }
    | {
        requiresResortSelection: true;
        resorts: Array<{ id: string; name: string }>;
      }
  > {
    const scope = body.scope ?? "resort";
    if (!body.email || !body.password) {
      throw new BadRequestException("email and password are required");
    }

    const result = await this.authService.login(
      body.email,
      body.password,
      body.resort_id,
      scope,
      request.ip,
      request.headers["user-agent"],
      body.mfa_code,
    );
    if ("requiresResortSelection" in result) return result;
    const csrfToken = randomUUID();
    const isProduction = process.env.NODE_ENV === "production";
    response.setHeader("X-CSRF-Token", csrfToken);
    response.cookie("castouri_session", result.token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? "none" : "strict",
      path: "/",
      expires: result.expiresAt,
    });
    response.cookie("castouri_csrf", csrfToken, {
      httpOnly: false,
      secure: isProduction,
      sameSite: isProduction ? "none" : "strict",
      path: "/",
      expires: result.expiresAt,
    });
    const auth = await this.authorization.forSession(
      result.userId,
      result.scope as "platform" | "resort" | "guest",
      result.resortId,
    );

    return {
      userId: result.userId,
      resortId: result.resortId,
      scope: result.scope,
      roles: auth.roles,
      permissions: auth.permissions,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  @Post("logout")
  @Version("1")
  @AllowExpiredSubscription()
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Revoke the current session" })
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logout(request.auth!.sessionToken);
    const isProduction = process.env.NODE_ENV === "production";
    const cookieOptions = {
      path: "/",
      secure: isProduction,
      sameSite: isProduction ? ("none" as const) : ("strict" as const),
    };
    response.clearCookie("castouri_session", cookieOptions);
    response.clearCookie("castouri_csrf", cookieOptions);
  }

  @Post("password/forgot")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(@Body() body: { email?: string }): Promise<{ accepted: true }> {
    if (!body.email) {
      throw new BadRequestException("email is required");
    }
    await this.authService.requestPasswordReset(body.email);
    return { accepted: true };
  }

  @Post("password/reset")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(@Body() body: { token?: string; password?: string }): Promise<void> {
    if (!body.token || !body.password) {
      throw new BadRequestException("token and password are required");
    }
    await this.authService.resetPassword(body.token, body.password);
  }

  @Post("email/verification/request")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async requestVerification(@Body() body: { email?: string }): Promise<{ accepted: true }> {
    if (!body.email) throw new BadRequestException("email is required");
    await this.authService.requestEmailVerificationByEmail(body.email);
    return { accepted: true };
  }

  @Post("guest/register")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async registerGuest(
    @Body()
    body: {
      resort_id?: string;
      email?: string;
      password?: string;
      first_name?: string;
      last_name?: string;
    },
  ): Promise<{ accepted: true }> {
    if (
      !body.resort_id ||
      !body.email ||
      !body.password ||
      !body.first_name?.trim() ||
      !body.last_name?.trim()
    ) {
      throw new BadRequestException(
        "resort_id, email, password, first_name and last_name are required",
      );
    }
    return this.authService.registerGuest(
      body.resort_id,
      body.email,
      body.password,
      body.first_name,
      body.last_name,
    );
  }

  @Post("email/verification/confirm")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async verifyEmail(@Body() body: { token?: string }): Promise<void> {
    if (!body.token) {
      throw new BadRequestException("token is required");
    }
    await this.authService.verifyEmail(body.token);
  }

  @Get("me")
  @Version("1")
  @AllowExpiredSubscription()
  @UseGuards(SessionGuard)
  async me(@Req() request: AuthenticatedRequest) {
    const auth = request.auth!;
    return {
      ...(await this.authService.profile(auth.userId)),
      scope: auth.scope,
      resortId: auth.resortId,
      roles: auth.roles,
      permissions: auth.permissions,
    };
  }

  @Patch("me")
  @Version("1")
  @UseGuards(SessionGuard)
  async updateProfile(
    @Req() request: AuthenticatedRequest,
    @Body() body: { displayName?: string },
  ) {
    if (typeof body.displayName !== "string") {
      throw new BadRequestException("displayName is required");
    }
    return this.authService.updateProfile(request.auth!.userId, body.displayName);
  }

  @Post("password/change")
  @Version("1")
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @Req() request: AuthenticatedRequest,
    @Body() body: { currentPassword?: string; newPassword?: string },
  ): Promise<void> {
    if (!body.currentPassword || !body.newPassword) {
      throw new BadRequestException("currentPassword and newPassword are required");
    }
    await this.authService.changePassword(
      request.auth!.userId,
      body.currentPassword,
      body.newPassword,
    );
  }

  @Post("mfa/setup")
  @Version("1")
  @UseGuards(SessionGuard)
  async setupMfa(@Req() request: AuthenticatedRequest) {
    return this.authService.setupMfa(request.auth!.userId);
  }

  @Post("mfa/enable")
  @Version("1")
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async enableMfa(
    @Req() request: AuthenticatedRequest,
    @Body() body: { code?: string },
  ): Promise<void> {
    if (!body.code) {
      throw new BadRequestException("code is required");
    }
    await this.authService.enableMfa(request.auth!.userId, body.code);
  }

  @Post("mfa/disable")
  @Version("1")
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async disableMfa(
    @Req() request: AuthenticatedRequest,
    @Body() body: { password?: string; code?: string },
  ): Promise<void> {
    if (!body.password || !body.code) {
      throw new BadRequestException("password and code are required");
    }
    await this.authService.disableMfa(request.auth!.userId, body.password, body.code);
  }

  @Get("sessions")
  @Version("1")
  @AllowExpiredSubscription()
  @UseGuards(SessionGuard)
  async sessions(@Req() request: AuthenticatedRequest) {
    return this.authService.sessions(request.auth!.userId, request.auth!.sessionToken);
  }

  @Post("sessions/:id/revoke")
  @Version("1")
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
  ): Promise<void> {
    await this.authService.revokeSession(request.auth!.userId, id);
  }

  @Get("login-history")
  @Version("1")
  @AllowExpiredSubscription()
  @UseGuards(SessionGuard)
  async loginHistory(@Req() request: AuthenticatedRequest) {
    return this.authService.loginHistory(request.auth!.userId);
  }

  @Post("staff/invitations")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("staff.invite")
  async inviteStaff(
    @Req() request: AuthenticatedRequest,
    @Body() body: { email?: string; roleCode?: string },
  ) {
    if (!request.auth!.resortId || !body.email || !body.roleCode) {
      throw new BadRequestException("email and roleCode are required in resort scope");
    }
    return this.authService.inviteStaff(
      request.auth!.userId,
      request.auth!.resortId,
      body.email,
      body.roleCode,
    );
  }

  @Post("staff/invitations/accept")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async acceptInvitation(
    @Body() body: { token?: string; password?: string; displayName?: string },
  ): Promise<void> {
    if (!body.token || !body.password || !body.displayName) {
      throw new BadRequestException("token, password and displayName are required");
    }
    await this.authService.acceptInvitation(body.token, body.password, body.displayName);
  }

  @Get("staff")
  @Version("1")
  @AllowExpiredSubscription()
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("staff.read")
  async staff(@Req() request: AuthenticatedRequest) {
    if (!request.auth!.resortId) {
      throw new ForbiddenException("Resort scope required");
    }
    return this.authService.staff(request.auth!.resortId);
  }

  @Patch("staff/:userId/status")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("staff.manage")
  async setStaffStatus(
    @Req() request: AuthenticatedRequest,
    @Param("userId") userId: string,
    @Body() body: { status?: "active" | "inactive" },
  ): Promise<{ updated: true }> {
    if (!request.auth!.resortId || !body.status || !["active", "inactive"].includes(body.status)) {
      throw new BadRequestException("Valid resort scope and status are required");
    }
    await this.authService.setStaffStatus(
      request.auth!.userId,
      request.auth!.resortId,
      userId,
      body.status,
    );
    return { updated: true };
  }

  @Get("permissions")
  @Version("1")
  @UseGuards(SessionGuard)
  async permissions(@Req() request: AuthenticatedRequest) {
    return {
      scope: request.auth!.scope,
      roles: request.auth!.roles,
      permissions: request.auth!.permissions,
    };
  }

  @Get("guest/me")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("guest.self.read")
  async guestProfile(@Req() request: AuthenticatedRequest) {
    if (!request.auth!.resortId) {
      throw new ForbiddenException("Guest scope required");
    }
    return this.authService.guestProfile(request.auth!.resortId, request.auth!.userId);
  }

  @Patch("guest/me")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("guest.self.manage")
  async updateGuestProfile(
    @Req() request: AuthenticatedRequest,
    @Body() body: { first_name?: string; last_name?: string; phone?: string },
  ) {
    if (!request.auth!.resortId || !body.first_name?.trim() || !body.last_name?.trim()) {
      throw new BadRequestException("first_name and last_name are required");
    }
    return this.authService.updateGuestProfile(
      request.auth!.resortId,
      request.auth!.userId,
      body.first_name,
      body.last_name,
      body.phone,
    );
  }

  @Get("guest/bookings")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("bookings.self.read")
  async guestBookings(@Req() request: AuthenticatedRequest) {
    if (!request.auth!.resortId) {
      throw new ForbiddenException("Guest scope required");
    }
    return this.authService.guestBookings(request.auth!.resortId, request.auth!.userId);
  }

  @Get("platform/roles")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("platform.roles.manage")
  async platformRoles() {
    return this.authService.platformRoles();
  }

  @Get("platform/users")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("platform.users.manage")
  async platformUsers() {
    return this.authService.platformUsers();
  }

  @Post("platform/users")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("platform.users.manage")
  async createPlatformUser(
    @Req() request: AuthenticatedRequest,
    @Body() body: { email?: string; displayName?: string; roleCodes?: string[] },
  ) {
    if (
      !body.email ||
      !Array.isArray(body.roleCodes) ||
      body.roleCodes.some((role) => typeof role !== "string")
    ) {
      throw new BadRequestException("email and roleCodes are required");
    }
    return this.authService.createPlatformUser(
      request.auth!.userId,
      body.email,
      body.displayName,
      body.roleCodes,
    );
  }

  @Put("platform/users/:userId/roles")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard)
  @RequirePermission("platform.users.manage")
  async setPlatformRoles(
    @Req() request: AuthenticatedRequest,
    @Param("userId") userId: string,
    @Body() body: { roleCodes?: string[] },
  ) {
    if (!Array.isArray(body.roleCodes) || body.roleCodes.some((role) => typeof role !== "string")) {
      throw new BadRequestException("roleCodes must be an array of role codes");
    }
    return this.authService.setPlatformRoles(request.auth!.userId, userId, body.roleCodes);
  }
}
