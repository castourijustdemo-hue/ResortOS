import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { PlatformService } from "./platform.service";

class PlatformScopeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.auth?.scope !== "platform") {
      throw new ForbiddenException("Platform administrator scope is required");
    }
    return true;
  }
}

@ApiTags("platform administration")
@Controller("platform")
@UseGuards(SessionGuard, PlatformScopeGuard, PermissionGuard)
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get("overview")
  @Version("1")
  @RequirePermission("platform.analytics.read")
  overview() {
    return this.platform.overview();
  }

  @Get("health")
  @Version("1")
  @RequirePermission("platform.analytics.read")
  health() {
    return this.platform.health();
  }

  @Get("usage")
  @Version("1")
  @RequirePermission("platform.analytics.read")
  usage() {
    return this.platform.usage();
  }

  @Get("resorts")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  resorts() {
    return this.platform.listResorts();
  }

  @Post("resorts")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  createResort(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.platform.createResort(request.auth!.userId, body);
  }

  @Patch("resorts/:resortId")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  updateResort(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.platform.updateResort(request.auth!.userId, resortId, body);
  }

  @Patch("resorts/:resortId/status")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  resortStatus(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Body() body: { status?: unknown },
  ) {
    return this.platform.setResortStatus(request.auth!.userId, resortId, body.status);
  }

  @Post("resorts/:resortId/domains")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  addDomain(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Body() body: { domain?: unknown },
  ) {
    return this.platform.addDomain(request.auth!.userId, resortId, body.domain);
  }

  @Patch("resorts/:resortId/domains/:domainId")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  setDomainStatus(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Param("domainId") domainId: string,
    @Body() body: { status?: unknown },
  ) {
    return this.platform.setDomainStatus(request.auth!.userId, resortId, domainId, body.status);
  }

  @Patch("resorts/:resortId/branding")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  branding(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Body() body: { theme?: unknown; branding?: unknown },
  ) {
    return this.platform.updateBranding(request.auth!.userId, resortId, body);
  }

  @Patch("resorts/:resortId/modules")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  modules(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Body() body: { enable?: unknown; disable?: unknown },
  ) {
    return this.platform.setModuleOverrides(request.auth!.userId, resortId, body);
  }

  @Get("resorts/:resortId/entitlements")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  entitlements(@Param("resortId") resortId: string) {
    return this.platform.entitlements(resortId);
  }

  @Get("plans")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  plans() {
    return this.platform.listPlans();
  }

  @Post("plans")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  createPlan(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.platform.createPlan(request.auth!.userId, body);
  }

  @Patch("plans/:code")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  updatePlan(
    @Req() request: AuthenticatedRequest,
    @Param("code") code: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.platform.updatePlan(request.auth!.userId, code, body);
  }

  @Get("subscriptions")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  subscriptions() {
    return this.platform.listSubscriptions();
  }

  @Post("resorts/:resortId/subscription")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  changeSubscription(
    @Req() request: AuthenticatedRequest,
    @Param("resortId") resortId: string,
    @Body() body: { planCode?: unknown; billingInterval?: unknown },
  ) {
    return this.platform.changeSubscription(request.auth!.userId, resortId, body);
  }

  @Patch("subscriptions/:subscriptionId/status")
  @Version("1")
  @RequirePermission("platform.subscriptions.manage")
  subscriptionStatus(
    @Req() request: AuthenticatedRequest,
    @Param("subscriptionId") subscriptionId: string,
    @Body() body: { status?: unknown },
  ) {
    return this.platform.setSubscriptionStatus(request.auth!.userId, subscriptionId, body.status);
  }

  @Get("invoices")
  @Version("1")
  @RequirePermission("platform.billing.read")
  invoices(@Query("resortId") resortId?: string) {
    return this.platform.listInvoices(resortId);
  }

  @Post("subscriptions/:subscriptionId/invoices")
  @Version("1")
  @RequirePermission("platform.billing.manage")
  createInvoice(
    @Req() request: AuthenticatedRequest,
    @Param("subscriptionId") subscriptionId: string,
  ) {
    return this.platform.createInvoice(request.auth!.userId, subscriptionId);
  }

  @Post("subscriptions/:subscriptionId/charges")
  @Version("1")
  @RequirePermission("platform.billing.manage")
  createCharge(
    @Req() request: AuthenticatedRequest,
    @Param("subscriptionId") subscriptionId: string,
    @Body() body: { chargeType?: unknown; description?: unknown; amount?: unknown },
  ) {
    return this.platform.createCustomCharge(request.auth!.userId, subscriptionId, body);
  }

  @Get("deployments")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  deployments() {
    return this.platform.listDeployments();
  }

  @Get("integrations")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  integrations() {
    return this.platform.integrationMonitoring();
  }

  @Patch("deployments/:deploymentId")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  updateDeployment(
    @Req() request: AuthenticatedRequest,
    @Param("deploymentId") deploymentId: string,
    @Body()
    body: {
      status?: unknown;
      region?: unknown;
      dataRegion?: unknown;
      appEndpoint?: unknown;
      databaseRef?: unknown;
      configuration?: unknown;
    },
  ) {
    return this.platform.updateDeployment(request.auth!.userId, deploymentId, body);
  }

  @Get("customer-requests")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  customerRequests() {
    return this.platform.listCustomerRequests();
  }

  @Patch("customer-requests/:requestId")
  @Version("1")
  @RequirePermission("platform.resorts.manage")
  updateCustomerRequest(
    @Req() request: AuthenticatedRequest,
    @Param("requestId") requestId: string,
    @Body() body: { status?: unknown; adminResponse?: unknown },
  ) {
    return this.platform.updateCustomerRequest(request.auth!.userId, requestId, body);
  }

  @Patch("invoices/:invoiceId")
  @Version("1")
  @RequirePermission("platform.billing.manage")
  invoiceStatus(
    @Req() request: AuthenticatedRequest,
    @Param("invoiceId") invoiceId: string,
    @Body() body: { status?: unknown; paymentReference?: unknown },
  ) {
    return this.platform.updateInvoiceStatus(request.auth!.userId, invoiceId, body);
  }

  @Get("audit")
  @Version("1")
  @RequirePermission("platform.audit.read")
  audit(
    @Query()
    query: {
      page?: unknown;
      pageSize?: unknown;
      resortId?: unknown;
      action?: unknown;
    },
  ) {
    return this.platform.auditLogs(query);
  }

  @Get("settings")
  @Version("1")
  @RequirePermission("platform.settings.manage")
  settings() {
    return this.platform.platformSettings();
  }

  @Patch("settings")
  @Version("1")
  @RequirePermission("platform.settings.manage")
  updateSettings(@Req() request: AuthenticatedRequest, @Body() body: { settings?: unknown }) {
    return this.platform.updatePlatformSettings(request.auth!.userId, body.settings);
  }

  @Patch("users/:userId/status")
  @Version("1")
  @RequirePermission("platform.users.manage")
  userStatus(
    @Req() request: AuthenticatedRequest,
    @Param("userId") userId: string,
    @Body() body: { status?: unknown },
  ) {
    return this.platform.setPlatformUserStatus(request.auth!.userId, userId, body.status);
  }
}
