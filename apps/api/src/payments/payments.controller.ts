import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
  RawBodyRequest,
  Req,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { PaymentsService } from "./payments.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("payments")
@Controller("payments")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get("providers")
  @Version("1")
  @ApiOperation({ summary: "List enabled hosted checkout providers for a resort" })
  async providers(@Query() query: Record<string, unknown>, @Req() request: Request) {
    const resort = await this.payments.resolveResort(
      query.resort ?? query.resortSlug,
      query.domain,
      request.headers.host,
    );
    return this.payments.publicProviders(resort.id);
  }

  @Post("checkout")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: "Create an idempotent hosted payment link for a reservation" })
  checkout(
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
    @Req() request: Request,
  ) {
    return this.payments.checkout(body, key, request.headers.host, request.headers.origin);
  }

  @Post("status/:id")
  @Version("1")
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: "Read a payment status for the reservation guest" })
  status(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() request: Request) {
    return this.payments.paymentStatus(id, body, request.headers.host);
  }

  @Post("webhooks/:configId")
  @Version("1")
  @ApiOperation({ summary: "Receive and verify a gateway webhook event" })
  webhook(@Param("configId") configId: string, @Req() request: RawBodyRequest<Request>) {
    return this.payments.handleWebhook(configId, request.rawBody, request.headers);
  }
}

@ApiTags("resort-payment-operations")
@Controller("resort-operations")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireModule("payments")
export class PaymentOperationsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get("payment-gateways")
  @Version("1")
  @RequirePermission("payments.read")
  gatewayConfigs(@Req() request: AuthenticatedRequest) {
    return this.payments.gatewayConfigs(this.resortId(request));
  }

  @Post("payment-gateways/:provider")
  @Version("1")
  @RequirePermission("payments.manage")
  saveGatewayConfig(
    @Req() request: AuthenticatedRequest,
    @Param("provider") provider: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.payments.saveGatewayConfig(
      this.resortId(request),
      request.auth!.userId,
      provider,
      body,
    );
  }

  @Post("payment-gateways/:id/disable")
  @Version("1")
  @RequirePermission("payments.manage")
  disableGateway(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.payments.disableGateway(this.resortId(request), request.auth!.userId, id);
  }

  @Get("payments")
  @Version("1")
  @RequirePermission("payments.read")
  listPayments(@Req() request: AuthenticatedRequest) {
    return this.payments.listPayments(this.resortId(request));
  }

  @Get("refunds")
  @Version("1")
  @RequirePermission("payments.read")
  listRefunds(@Req() request: AuthenticatedRequest) {
    return this.payments.listRefunds(this.resortId(request));
  }

  @Get("payment-bookings")
  @Version("1")
  @RequirePermission("payments.record")
  paymentBookings(@Req() request: AuthenticatedRequest) {
    return this.payments.paymentBookings(this.resortId(request));
  }

  @Get("payments/reconciliation")
  @Version("1")
  @RequirePermission("payments.read")
  reconciliation(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    return this.payments.reconciliation(this.resortId(request), query.from, query.to);
  }

  @Post("payments/:id/reconcile")
  @Version("1")
  @RequirePermission("payments.manage")
  reconcilePayment(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.payments.reconcilePayment(this.resortId(request), request.auth!.userId, id);
  }

  @Post("payments/manual")
  @Version("1")
  @RequirePermission("payments.record")
  manualPayment(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    return this.payments.recordManualPayment(
      this.resortId(request),
      request.auth!.userId,
      body,
      key,
    );
  }

  @Post("refunds")
  @Version("1")
  @RequirePermission("payments.refund")
  requestRefund(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    return this.payments.requestRefund(this.resortId(request), request.auth!.userId, body, key);
  }

  @Post("refunds/manual")
  @Version("1")
  @RequirePermission("payments.refund")
  manualRefund(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    return this.payments.recordManualRefund(
      this.resortId(request),
      request.auth!.userId,
      body,
      key,
    );
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}
