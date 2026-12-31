import {
  Body,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import { Request, Response } from "express";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { CrmService } from "./crm.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("guest-crm")
@Controller("resort-operations/crm")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
export class CrmController {
  constructor(private readonly crm: CrmService) {}

  @Get("guests")
  @Version("1")
  @RequirePermission("guests.read")
  @RequireModule("crm")
  @ApiOperation({ summary: "Search and segment this resort's guest profiles" })
  guests(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    return this.crm.listGuests(this.resortId(request), query, this.canReadGuestFinancials(request));
  }

  @Get("guests/duplicates")
  @Version("1")
  @RequirePermission("guests.merge")
  @RequireModule("crm")
  duplicateCandidates(@Req() request: AuthenticatedRequest) {
    return this.crm.duplicateCandidates(this.resortId(request));
  }

  @Get("guests/export.csv")
  @Version("1")
  @RequirePermission("guests.export")
  @RequireModule("crm")
  async exportGuests(@Req() request: AuthenticatedRequest, @Res() response: Response) {
    const csv = await this.crm.exportGuests(
      this.resortId(request),
      this.canReadGuestFinancials(request),
    );
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", 'attachment; filename="guest-export.csv"');
    response.send(csv);
  }

  @Get("guests/:id")
  @Version("1")
  @RequirePermission("guests.read")
  @RequireModule("crm")
  guest(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.crm.guest(this.resortId(request), id, this.canReadGuestFinancials(request));
  }

  @Post("guests")
  @Version("1")
  @RequirePermission("guests.manage")
  @RequireModule("crm")
  createGuest(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.crm.createGuest(
      this.resortId(request),
      request.auth!.userId,
      body,
      this.canReadGuestFinancials(request),
    );
  }

  @Patch("guests/:id")
  @Version("1")
  @RequirePermission("guests.manage")
  @RequireModule("crm")
  updateGuest(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.updateGuest(
      this.resortId(request),
      id,
      request.auth!.userId,
      body,
      this.canReadGuestFinancials(request),
    );
  }

  @Post("guests/:id/merge")
  @Version("1")
  @RequirePermission("guests.merge")
  @RequireModule("crm")
  mergeGuests(
    @Req() request: AuthenticatedRequest,
    @Param("id") sourceId: string,
    @Body() body: { targetGuestId?: string },
  ) {
    if (!body.targetGuestId) throw new BadRequestException("Choose the guest profile to keep");
    return this.crm.mergeGuests(
      this.resortId(request),
      sourceId,
      body.targetGuestId,
      request.auth!.userId,
      this.canReadGuestFinancials(request),
    );
  }

  @Post("guests/:id/notes")
  @Version("1")
  @RequirePermission("guests.manage")
  @RequireModule("crm")
  addNote(
    @Req() request: AuthenticatedRequest,
    @Param("id") guestId: string,
    @Body() body: { note?: unknown },
  ) {
    return this.crm.addNote(this.resortId(request), guestId, request.auth!.userId, body.note);
  }

  @Post("guests/:id/occasions")
  @Version("1")
  @RequirePermission("guests.manage")
  @RequireModule("crm")
  addOccasion(
    @Req() request: AuthenticatedRequest,
    @Param("id") guestId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.addOccasion(this.resortId(request), guestId, body);
  }

  @Post("ota-reservations/:id/guest")
  @Version("1")
  @RequirePermission("guests.manage")
  @RequireModule("crm")
  attachOtaReservationGuest(
    @Req() request: AuthenticatedRequest,
    @Param("id") reservationId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.attachOtaReservationGuest(
      this.resortId(request),
      reservationId,
      request.auth!.userId,
      body,
    );
  }

  @Get("enquiries")
  @Version("1")
  @RequirePermission("enquiries.read")
  @RequireModule("enquiries")
  enquiries(@Req() request: AuthenticatedRequest, @Query("status") status?: string) {
    return this.crm.enquiries(this.resortId(request), status);
  }

  @Patch("enquiries/:id")
  @Version("1")
  @RequirePermission("enquiries.manage")
  @RequireModule("enquiries")
  updateEnquiry(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.updateEnquiry(this.resortId(request), id, request.auth!.userId, body);
  }

  @Get("settings")
  @Version("1")
  @RequirePermission("guest.crm.settings.manage")
  @RequireModule("crm")
  crmSettings(@Req() request: AuthenticatedRequest) {
    return this.crm.crmSettings(this.resortId(request));
  }

  @Patch("settings")
  @Version("1")
  @RequirePermission("guest.crm.settings.manage")
  @RequireModule("crm")
  updateCrmSettings(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.crm.updateCrmSettings(this.resortId(request), request.auth!.userId, body);
  }

  @Get("privacy-requests")
  @Version("1")
  @RequirePermission("guests.privacy.manage")
  @RequireModule("crm")
  privacyRequests(@Req() request: AuthenticatedRequest) {
    return this.crm.listPrivacyRequests(this.resortId(request));
  }

  @Post("privacy-requests")
  @Version("1")
  @RequirePermission("guests.privacy.manage")
  @RequireModule("crm")
  createPrivacyRequest(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.createPrivacyRequestForGuest(
      this.resortId(request),
      request.auth!.userId,
      body,
    );
  }

  @Patch("privacy-requests/:id")
  @Version("1")
  @RequirePermission("guests.privacy.manage")
  @RequireModule("crm")
  updatePrivacyRequest(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.updatePrivacyRequest(this.resortId(request), id, request.auth!.userId, body);
  }

  @Get("guest/self/export")
  @Version("1")
  @RequirePermission("guest.self.read")
  ownDataExport(@Req() request: AuthenticatedRequest) {
    return this.crm.ownDataExport(this.guestResortId(request), request.auth!.userId);
  }

  @Get("guest/self/privacy-requests")
  @Version("1")
  @RequirePermission("guest.self.read")
  ownPrivacyRequests(@Req() request: AuthenticatedRequest) {
    return this.crm.ownPrivacyRequests(this.guestResortId(request), request.auth!.userId);
  }

  @Post("guest/self/privacy-requests")
  @Version("1")
  @RequirePermission("guest.self.manage")
  createOwnPrivacyRequest(
    @Req() request: AuthenticatedRequest,
    @Body() body: { requestType?: unknown },
  ) {
    return this.crm.createOwnPrivacyRequest(
      this.guestResortId(request),
      request.auth!.userId,
      body.requestType,
    );
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }

  private guestResortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "guest" || !request.auth.resortId) {
      throw new ForbiddenException("Guest scope is required");
    }
    return request.auth.resortId;
  }

  private canReadGuestFinancials(request: AuthenticatedRequest): boolean {
    return request.auth!.permissions.some((permission) =>
      ["payments.read", "reports.finance"].includes(permission),
    );
  }
}

@ApiTags("guest-crm")
@Controller("crm")
export class CrmPublicController {
  constructor(private readonly crm: CrmService) {}

  @Post("enquiries/public")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: "Submit a resort website enquiry" })
  createPublicEnquiry(
    @Req() request: Request,
    @Headers("host") host: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.crm.createPublicEnquiry(host ?? request.headers.host, body);
  }
}
