import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import {
  AllowExpiredSubscription,
  AuthenticatedRequest,
  SessionGuard,
} from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { PlatformService } from "./platform.service";

@ApiTags("resort-subscription")
@Controller("resort-operations/subscription")
@UseGuards(SessionGuard, PermissionGuard)
export class ResortSubscriptionController {
  constructor(private readonly platform: PlatformService) {}

  @Get()
  @Version("1")
  @AllowExpiredSubscription()
  @RequirePermission("resort.manage")
  getSubscription(@Req() request: AuthenticatedRequest) {
    return this.platform.resortSubscription(this.resortId(request));
  }

  @Post("requests")
  @Version("1")
  @AllowExpiredSubscription()
  @RequirePermission("resort.manage")
  createRequest(
    @Req() request: AuthenticatedRequest,
    @Body() body: { requestType?: unknown; subject?: unknown; details?: unknown },
  ) {
    return this.platform.submitCustomerRequest(this.resortId(request), request.auth!.userId, body);
  }

  @Get("invoices/:invoiceId/download")
  @Version("1")
  @AllowExpiredSubscription()
  @RequirePermission("resort.manage")
  async downloadInvoice(
    @Req() request: AuthenticatedRequest,
    @Param("invoiceId") invoiceId: string,
    @Res() response: Response,
  ) {
    const pdf = await this.platform.downloadResortInvoice(this.resortId(request), invoiceId);
    response.setHeader("Content-Type", "application/pdf");
    response.setHeader("Content-Disposition", `attachment; filename="invoice-${invoiceId}.pdf"`);
    response.send(pdf);
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}
