import {
  Body,
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { BookingService } from "./booking.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("booking")
@Controller("booking")
export class BookingController {
  constructor(private readonly booking: BookingService) {}

  @Get("availability")
  @Version("1")
  @ApiOperation({ summary: "Search public availability and rate plans" })
  availability(@Query() query: Record<string, unknown>, @Req() request: Request) {
    return this.booking.availability(this.withChildAges(query), request.headers.host);
  }

  @Post("quote")
  @Version("1")
  @ApiOperation({ summary: "Calculate server-side booking prices and taxes" })
  quote(@Body() body: Record<string, unknown>, @Req() request: Request) {
    return this.booking.quote(body, request.headers.host);
  }

  @Post("holds")
  @Version("1")
  @ApiOperation({ summary: "Atomically place an idempotent temporary inventory hold" })
  createHold(
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
    @Req() request: Request,
  ) {
    return this.booking.createHold(body, request.headers.host, key);
  }

  @Get("holds/:id")
  @Version("1")
  @ApiOperation({ summary: "Read a guest's active temporary inventory hold for checkout" })
  publicHold(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.booking.publicHold(id, query, request.headers.host);
  }

  @Post("holds/:id/release")
  @Version("1")
  @ApiOperation({ summary: "Release a guest's temporary inventory hold" })
  releaseHold(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.booking.releaseHold(body, id, request.headers.host);
  }

  @Post("complete")
  @Version("1")
  @ApiOperation({ summary: "Create a pending reservation from a live inventory hold" })
  complete(
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
    @Req() request: Request,
  ) {
    return this.booking.complete(body, request.headers.host, key);
  }

  private withChildAges(query: Record<string, unknown>) {
    const ages = query.childAges ?? query.childrenAges;
    if (ages === undefined || Array.isArray(ages)) return query;
    if (typeof ages !== "string") throw new BadRequestException("Invalid child ages");
    const childAges = ages
      ? ages.split(",").map((age) => {
          if (!/^\d{1,2}$/.test(age.trim())) throw new BadRequestException("Invalid child ages");
          return Number(age);
        })
      : [];
    return { ...query, childAges };
  }
}

@ApiTags("resort-operations")
@Controller("resort-operations")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireModule("booking_engine")
export class ManualBookingController {
  constructor(private readonly booking: BookingService) {}

  @Get("booking-options")
  @Version("1")
  @RequirePermission("bookings.manage")
  @ApiOperation({ summary: "Read this resort's room and rate options for manual bookings" })
  options(@Req() request: AuthenticatedRequest) {
    const auth = request.auth;
    if (auth?.scope !== "resort" || !auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return this.booking.staffOptions(auth.resortId);
  }

  @Post("bookings/manual")
  @Version("1")
  @RequirePermission("bookings.manage")
  @ApiOperation({ summary: "Create a tenant-scoped manual reservation" })
  createManual(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    const auth = request.auth;
    if (auth?.scope !== "resort" || !auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return this.booking.createManualBooking(auth.resortId, auth.userId, body, key);
  }

  @Post("bookings/:id/guest-portal-link")
  @Version("1")
  @RequirePermission("bookings.manage")
  @ApiOperation({ summary: "Issue a secure guest self-service link for this reservation" })
  guestPortalLink(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    const auth = request.auth;
    if (auth?.scope !== "resort" || !auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return this.booking.issueGuestPortalLink(auth.resortId, auth.userId, id);
  }
}
