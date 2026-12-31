import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { AiConciergeService } from "./ai-concierge.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("ai-concierge")
@Controller("ai-concierge")
export class AiConciergeController {
  constructor(private readonly concierge: AiConciergeService) {}

  @Get("public-config")
  @Version("1")
  publicConfig(@Query() query: Record<string, unknown>, @Req() request: Request) {
    return this.concierge.publicConfig(query, request.headers.host);
  }

  @Post("conversations")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: "Start a consented public AI concierge conversation" })
  startConversation(@Body() body: Record<string, unknown>, @Req() request: Request) {
    return this.concierge.startConversation(body, request.headers.host);
  }

  @Get("conversations/:token")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  publicConversation(@Param("token") token: string) {
    return this.concierge.publicConversation(token);
  }

  @Post("conversations/:token/messages")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: "Send a guest message to the resort's configured AI concierge" })
  sendMessage(@Param("token") token: string, @Body() body: Record<string, unknown>) {
    return this.concierge.sendMessage(token, body);
  }

  @Post("conversations/:token/escalate")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  escalate(@Param("token") token: string, @Body() body: Record<string, unknown>) {
    return this.concierge.escalate(token, body);
  }

  @Delete("conversations/:token")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  deleteConversation(@Param("token") token: string) {
    return this.concierge.deleteConversation(token);
  }
}

@ApiTags("resort-ai-concierge")
@Controller("resort-operations/ai-concierge")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireModule("ai_concierge")
export class AiConciergeOperationsController {
  constructor(private readonly concierge: AiConciergeService) {}

  @Get("config")
  @Version("1")
  @RequirePermission("ai.read")
  getConfig(@Req() request: AuthenticatedRequest) {
    return this.concierge.getConfig(this.resortId(request));
  }

  @Put("config")
  @Version("1")
  @RequirePermission("ai.manage")
  saveConfig(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.concierge.saveConfig(this.resortId(request), request.auth!.userId, body);
  }

  @Get("knowledge")
  @Version("1")
  @RequirePermission("ai.read")
  knowledge(@Req() request: AuthenticatedRequest) {
    return this.concierge.listKnowledge(this.resortId(request));
  }

  @Post("knowledge")
  @Version("1")
  @RequirePermission("ai.manage")
  createKnowledge(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.concierge.createKnowledge(this.resortId(request), body);
  }

  @Patch("knowledge/:id")
  @Version("1")
  @RequirePermission("ai.manage")
  updateKnowledge(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.concierge.updateKnowledge(this.resortId(request), id, body);
  }

  @Delete("knowledge/:id")
  @Version("1")
  @RequirePermission("ai.manage")
  deleteKnowledge(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.concierge.deleteKnowledge(this.resortId(request), id);
  }

  @Get("conversations")
  @Version("1")
  @RequirePermission("ai.read")
  conversations(@Req() request: AuthenticatedRequest) {
    return this.concierge.listConversations(this.resortId(request));
  }

  @Get("conversations/:id")
  @Version("1")
  @RequirePermission("ai.read")
  conversation(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.concierge.conversationDetail(this.resortId(request), id);
  }

  @Delete("conversations/:id")
  @Version("1")
  @RequirePermission("ai.manage")
  deleteAdminConversation(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.concierge.deleteAdminConversation(this.resortId(request), id);
  }

  @Get("escalations")
  @Version("1")
  @RequirePermission("ai.read")
  escalations(@Req() request: AuthenticatedRequest) {
    return this.concierge.listEscalations(this.resortId(request));
  }

  @Patch("escalations/:id")
  @Version("1")
  @RequirePermission("ai.manage")
  updateEscalation(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.concierge.updateEscalation(
      this.resortId(request),
      request.auth!.userId,
      id,
      body.status,
    );
  }

  @Get("usage")
  @Version("1")
  @RequirePermission("ai.read")
  usage(@Req() request: AuthenticatedRequest, @Query("days") days?: string) {
    return this.concierge.usageSummary(this.resortId(request), days);
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}
