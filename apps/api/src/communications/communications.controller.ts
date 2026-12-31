import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { RawBodyRequest } from "@nestjs/common";
import { Request, Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import {
  ModuleEntitlementGuard,
  RequireCommunicationModule,
} from "../platform/module-entitlement.guard";
import { CommunicationsService } from "./communications.service";

@ApiTags("resort-communications")
@Controller("communications")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireCommunicationModule()
export class CommunicationsController {
  constructor(private readonly communications: CommunicationsService) {}

  @Get("config")
  @Version("1")
  @RequirePermission("communications.read")
  configs(@Req() request: AuthenticatedRequest) {
    return this.communications.listConfigs(this.resortId(request));
  }

  @Put("config/:channel")
  @Version("1")
  @RequirePermission("communications.config")
  saveConfig(
    @Req() request: AuthenticatedRequest,
    @Param("channel") channel: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.communications.saveConfig(
      this.resortId(request),
      request.auth!.userId,
      channel,
      body,
    );
  }

  @Get("templates")
  @Version("1")
  @RequirePermission("communications.read")
  templates(@Req() request: AuthenticatedRequest) {
    return this.communications.listTemplates(this.resortId(request));
  }

  @Post("templates")
  @Version("1")
  @RequirePermission("communications.manage")
  createTemplate(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.communications.createTemplate(this.resortId(request), request.auth!.userId, body);
  }

  @Put("templates/:id")
  @Version("1")
  @RequirePermission("communications.manage")
  updateTemplate(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.communications.updateTemplate(
      this.resortId(request),
      request.auth!.userId,
      id,
      body,
    );
  }

  @Delete("templates/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("communications.manage")
  deleteTemplate(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.communications.deleteTemplate(this.resortId(request), request.auth!.userId, id);
  }

  @Get("messages")
  @Version("1")
  @RequirePermission("communications.read")
  messages(@Req() request: AuthenticatedRequest, @Query("limit") limit?: string) {
    return this.communications.listMessages(this.resortId(request), limit);
  }

  @Post("messages")
  @Version("1")
  @RequirePermission("communications.send")
  send(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    return this.communications.sendManual(
      this.resortId(request),
      request.auth!.userId,
      body,
      idempotencyKey,
    );
  }

  @Post("messages/:id/retry")
  @Version("1")
  @RequirePermission("communications.send")
  retry(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.communications.retryMessage(this.resortId(request), request.auth!.userId, id);
  }

  @Get("guests/:guestId/consents")
  @Version("1")
  @RequirePermission("communications.read")
  consents(@Req() request: AuthenticatedRequest, @Param("guestId") guestId: string) {
    return this.communications.listGuestConsents(this.resortId(request), guestId);
  }

  @Get("consents")
  @Version("1")
  @RequirePermission("communications.read")
  allConsents(@Req() request: AuthenticatedRequest) {
    return this.communications.listConsents(this.resortId(request));
  }

  @Put("guests/:guestId/consent")
  @Version("1")
  @RequirePermission("communications.consent")
  consent(
    @Req() request: AuthenticatedRequest,
    @Param("guestId") guestId: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (typeof body.granted !== "boolean") {
      throw new BadRequestException("Consent grant must be a boolean");
    }
    return this.communications.setConsent(
      this.resortId(request),
      guestId,
      body.channel,
      body.granted,
      "staff",
      request.auth!.userId,
    );
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}

@ApiTags("communication-webhooks")
@Controller("communications")
export class CommunicationWebhookController {
  constructor(private readonly communications: CommunicationsService) {}

  @Get("unsubscribe")
  @Version("1")
  unsubscribe(@Query("token") token: string) {
    return this.communications.unsubscribe(token);
  }

  @Post("unsubscribe")
  @Version("1")
  @HttpCode(HttpStatus.OK)
  unsubscribeOneClick(
    @Query("token") queryToken: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const token = queryToken ?? body.token;
    if (typeof token !== "string") {
      throw new BadRequestException("Unsubscribe token is required");
    }
    return this.communications.unsubscribe(token);
  }

  @Post("webhooks/twilio/status/:notificationId")
  @Version("1")
  @HttpCode(HttpStatus.OK)
  twilioStatus(
    @Param("notificationId") notificationId: string,
    @Body() body: Record<string, unknown>,
    @Headers("x-twilio-signature") signature?: string,
  ) {
    return this.communications.handleTwilioStatus(notificationId, body, signature);
  }

  @Post("webhooks/twilio/inbound")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  async twilioInbound(
    @Body() body: Record<string, unknown>,
    @Headers("x-twilio-signature") signature?: string,
  ): Promise<void> {
    await this.communications.handleTwilioInbound(body, signature);
  }

  @Get("webhooks/meta")
  @Version("1")
  metaVerification(
    @Query("hub.mode") mode: string,
    @Query("hub.verify_token") verifyToken: string,
    @Query("hub.challenge") challenge: string,
    @Res() response: Response,
  ) {
    const expected = process.env.META_WEBHOOK_VERIFY_TOKEN;
    if (!expected || mode !== "subscribe" || !this.constantTimeEqual(verifyToken, expected)) {
      throw new ForbiddenException("Meta webhook verification failed");
    }
    response.status(HttpStatus.OK).send(challenge);
  }

  @Post("webhooks/meta")
  @Version("1")
  @HttpCode(HttpStatus.OK)
  metaWebhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers("x-hub-signature-256") signature?: string,
  ) {
    return this.communications.handleMetaWebhook(request.rawBody, signature);
  }

  private constantTimeEqual(value: string, expected: string): boolean {
    const left = Buffer.from(value);
    const right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
  }
}
