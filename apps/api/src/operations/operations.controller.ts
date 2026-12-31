import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Version,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { OperationsService } from "./operations.service";
import { CrmService } from "../crm/crm.service";
import { HousekeepingMaintenanceService } from "./housekeeping-maintenance.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("resort-operations")
@Controller("resort-operations")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireModule("booking_engine")
export class OperationsController {
  constructor(
    private readonly operations: OperationsService,
    private readonly crm: CrmService,
    private readonly housekeepingMaintenance: HousekeepingMaintenanceService,
  ) {}

  @Get("dashboard")
  @Version("1")
  @RequirePermission("resort.read")
  @ApiOperation({ summary: "Read resort dashboard metrics and arrivals" })
  dashboard(@Req() request: AuthenticatedRequest) {
    return this.operations.dashboard(
      this.resortId(request),
      request.auth!.permissions.some((permission) =>
        ["payments.read", "reports.finance"].includes(permission),
      ),
      request.auth!.permissions.includes("bookings.read"),
    );
  }

  @Get("reports/monthly")
  @Version("1")
  @RequirePermission("reports.read")
  @RequireModule("reports")
  monthlyReport(@Req() request: AuthenticatedRequest) {
    return this.operations.dashboard(
      this.resortId(request),
      request.auth!.permissions.includes("reports.finance"),
      request.auth!.permissions.includes("bookings.read"),
    );
  }

  @Get("bookings")
  @Version("1")
  @RequirePermission("bookings.read")
  bookings(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    return this.operations.bookings(this.resortId(request), query);
  }

  @Get("bookings/:id")
  @Version("1")
  @RequirePermission("bookings.read")
  booking(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.booking(this.resortId(request), id);
  }

  @Patch("bookings/:id/status")
  @Version("1")
  @RequirePermission("bookings.manage")
  updateBookingStatus(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateBookingStatus(
      this.resortId(request),
      id,
      request.auth!.userId,
      body.status,
    );
  }

  @Get("guest-requests")
  @Version("1")
  @RequirePermission("bookings.read")
  @ApiOperation({ summary: "List guest portal service requests for this resort" })
  guestRequests(@Req() request: AuthenticatedRequest, @Query("status") status?: string) {
    return this.operations.guestRequests(this.resortId(request), status);
  }

  @Patch("guest-requests/:id/status")
  @Version("1")
  @RequirePermission("bookings.manage")
  @ApiOperation({ summary: "Update the status of a guest portal service request" })
  updateGuestRequestStatus(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateGuestRequestStatus(
      this.resortId(request),
      id,
      request.auth!.userId,
      body.status,
    );
  }

  @Get("rooms")
  @Version("1")
  @RequirePermission("rooms.read")
  rooms(@Req() request: AuthenticatedRequest) {
    return this.housekeepingMaintenance.rooms(this.resortId(request));
  }

  @Post("room-types")
  @Version("1")
  @RequirePermission("rooms.manage")
  createRoomType(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.createRoomType(this.resortId(request), body);
  }

  @Patch("room-types/:id")
  @Version("1")
  @RequirePermission("rooms.manage")
  updateRoomType(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateRoomType(this.resortId(request), id, body);
  }

  @Delete("room-types/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("rooms.manage")
  archiveRoomType(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.archiveRoomType(this.resortId(request), id);
  }

  @Post("rooms")
  @Version("1")
  @RequirePermission("rooms.manage")
  createRoom(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.createRoom(this.resortId(request), body);
  }

  @Patch("rooms/:id/status")
  @Version("1")
  @RequirePermission("rooms.manage")
  updateRoomStatus(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.updateOperationalRoomStatus(
      this.resortId(request),
      id,
      request.auth!.userId,
      body.status,
    );
  }

  @Get("housekeeping/workboard")
  @Version("1")
  @RequirePermission("housekeeping.read")
  @RequireModule("housekeeping")
  workboard(@Req() request: AuthenticatedRequest) {
    return this.housekeepingMaintenance.workboard(this.resortId(request));
  }

  @Get("housekeeping/staff")
  @Version("1")
  @RequirePermission("housekeeping.read")
  @RequireModule("housekeeping")
  housekeepingStaff(@Req() request: AuthenticatedRequest) {
    return this.housekeepingMaintenance.housekeepingStaff(this.resortId(request));
  }

  @Get("housekeeping/tasks")
  @Version("1")
  @RequirePermission("housekeeping.read")
  @RequireModule("housekeeping")
  housekeepingTasks(@Req() request: AuthenticatedRequest, @Query("status") status?: string) {
    return this.housekeepingMaintenance.housekeepingTasks(this.resortId(request), status);
  }

  @Post("housekeeping/tasks")
  @Version("1")
  @RequirePermission("housekeeping.manage")
  @RequireModule("housekeeping")
  createHousekeepingTask(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.createHousekeepingTask(
      this.resortId(request),
      request.auth!.userId,
      body,
    );
  }

  @Patch("housekeeping/tasks/:id")
  @Version("1")
  @RequirePermission("housekeeping.manage")
  @RequireModule("housekeeping")
  updateHousekeepingTask(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.updateHousekeepingTask(
      this.resortId(request),
      id,
      request.auth!.userId,
      body,
    );
  }

  @Patch("housekeeping/rooms/:id/status")
  @Version("1")
  @RequirePermission("housekeeping.manage")
  @RequireModule("housekeeping")
  setHousekeepingRoomStatus(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.setHousekeepingRoomStatus(
      this.resortId(request),
      id,
      request.auth!.userId,
      body.status,
    );
  }

  @Get("maintenance/staff")
  @Version("1")
  @RequirePermission("maintenance.read")
  @RequireModule("maintenance")
  maintenanceStaff(@Req() request: AuthenticatedRequest) {
    return this.housekeepingMaintenance.maintenanceStaff(this.resortId(request));
  }

  @Get("maintenance/tasks")
  @Version("1")
  @RequirePermission("maintenance.read")
  @RequireModule("maintenance")
  maintenanceTasks(@Req() request: AuthenticatedRequest, @Query("status") status?: string) {
    return this.housekeepingMaintenance.maintenanceTasks(this.resortId(request), status);
  }

  @Post("maintenance/tasks")
  @Version("1")
  @RequirePermission("maintenance.manage")
  @RequireModule("maintenance")
  createMaintenanceTask(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.createMaintenanceTask(
      this.resortId(request),
      request.auth!.userId,
      body,
    );
  }

  @Patch("maintenance/tasks/:id")
  @Version("1")
  @RequirePermission("maintenance.manage")
  @RequireModule("maintenance")
  updateMaintenanceTask(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.updateMaintenanceTask(
      this.resortId(request),
      id,
      request.auth!.userId,
      body,
    );
  }

  @Post("maintenance/tasks/:id/expenses")
  @Version("1")
  @RequirePermission("maintenance.manage")
  @RequireModule("maintenance")
  createMaintenanceExpense(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.createMaintenanceExpense(
      this.resortId(request),
      id,
      request.auth!.userId,
      body,
    );
  }

  @Post("maintenance/tasks/:id/photos")
  @Version("1")
  @RequirePermission("maintenance.manage")
  @RequireModule("maintenance")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  uploadMaintenancePhoto(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException("A maintenance photo is required");
    return this.housekeepingMaintenance.uploadMaintenancePhoto(
      this.resortId(request),
      id,
      request.auth!.userId,
      file,
    );
  }

  @Patch("maintenance/rooms/:id/status")
  @Version("1")
  @RequirePermission("maintenance.manage")
  @RequireModule("maintenance")
  setMaintenanceRoomStatus(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.housekeepingMaintenance.updateOperationalRoomStatus(
      this.resortId(request),
      id,
      request.auth!.userId,
      body.status,
    );
  }

  @Get("maintenance/recurring")
  @Version("1")
  @RequirePermission("maintenance.read")
  @RequireModule("maintenance")
  recurringMaintenance(@Req() request: AuthenticatedRequest) {
    return this.housekeepingMaintenance.recurringMaintenanceIssues(this.resortId(request));
  }

  @Patch("rooms/:id")
  @Version("1")
  @RequirePermission("rooms.manage")
  updateRoom(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateRoom(this.resortId(request), id, body);
  }

  @Delete("rooms/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("rooms.manage")
  archiveRoom(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.archiveRoom(this.resortId(request), id);
  }

  @Post("room-types/:id/amenities")
  @Version("1")
  @RequirePermission("rooms.manage")
  addAmenity(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.addAmenity(this.resortId(request), id, body);
  }

  @Delete("amenities/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("rooms.manage")
  deleteAmenity(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.deleteAmenity(this.resortId(request), id);
  }

  @Get("rate-plans")
  @Version("1")
  @RequirePermission("rates.read")
  ratePlans(@Req() request: AuthenticatedRequest) {
    return this.operations.ratePlans(this.resortId(request));
  }

  @Post("rate-plans")
  @Version("1")
  @RequirePermission("rates.manage")
  createRatePlan(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.createRatePlan(this.resortId(request), body);
  }

  @Patch("rate-plans/:id")
  @Version("1")
  @RequirePermission("rates.manage")
  updateRatePlan(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateRatePlan(this.resortId(request), id, body);
  }

  @Delete("rate-plans/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("rates.manage")
  archiveRatePlan(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.archiveRatePlan(this.resortId(request), id);
  }

  @Post("seasonal-rates")
  @Version("1")
  @RequirePermission("rates.manage")
  createSeasonalRate(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.createSeasonalRate(this.resortId(request), body);
  }

  @Patch("seasonal-rates/:id")
  @Version("1")
  @RequirePermission("rates.manage")
  updateSeasonalRate(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateSeasonalRate(this.resortId(request), id, body);
  }

  @Delete("seasonal-rates/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("rates.manage")
  deleteSeasonalRate(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.deleteSeasonalRate(this.resortId(request), id);
  }

  @Get("inventory")
  @Version("1")
  @RequirePermission("inventory.read")
  inventory(
    @Req() request: AuthenticatedRequest,
    @Query("from") from: string,
    @Query("to") to: string,
  ) {
    return this.operations.inventory(this.resortId(request), from, to);
  }

  @Put("inventory")
  @Version("1")
  @RequirePermission("inventory.manage")
  updateInventory(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.upsertInventory(this.resortId(request), body);
  }

  @Get("guests")
  @Version("1")
  @RequirePermission("guests.read")
  guests(@Req() request: AuthenticatedRequest, @Query("q") query?: string) {
    const includeFinancials = request.auth!.permissions.some((permission) =>
      ["payments.read", "reports.finance"].includes(permission),
    );
    return this.crm.listGuests(this.resortId(request), { q: query }, includeFinancials);
  }

  @Post("guests")
  @Version("1")
  @RequirePermission("guests.manage")
  createGuest(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const includeFinancials = request.auth!.permissions.some((permission) =>
      ["payments.read", "reports.finance"].includes(permission),
    );
    return this.crm.createGuest(
      this.resortId(request),
      request.auth!.userId,
      body,
      includeFinancials,
    );
  }

  @Patch("guests/:id")
  @Version("1")
  @RequirePermission("guests.manage")
  updateGuest(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const includeFinancials = request.auth!.permissions.some((permission) =>
      ["payments.read", "reports.finance"].includes(permission),
    );
    return this.crm.updateGuest(
      this.resortId(request),
      id,
      request.auth!.userId,
      body,
      includeFinancials,
    );
  }

  @Delete("guests/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("guests.manage")
  archiveGuest(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.crm.archiveGuest(this.resortId(request), id, request.auth!.userId);
  }

  @Get("coupons")
  @Version("1")
  @RequirePermission("coupons.manage")
  coupons(@Req() request: AuthenticatedRequest) {
    return this.operations.coupons(this.resortId(request));
  }

  @Post("coupons")
  @Version("1")
  @RequirePermission("coupons.manage")
  createCoupon(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.createCoupon(this.resortId(request), body);
  }

  @Patch("coupons/:id")
  @Version("1")
  @RequirePermission("coupons.manage")
  updateCoupon(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateCoupon(this.resortId(request), id, body);
  }

  @Delete("coupons/:id")
  @Version("1")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission("coupons.manage")
  deleteCoupon(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.operations.deleteCoupon(this.resortId(request), id);
  }

  @Get("configuration")
  @Version("1")
  @RequirePermission("resort.read")
  configuration(@Req() request: AuthenticatedRequest) {
    return this.operations.configuration(this.resortId(request));
  }

  @Patch("configuration")
  @Version("1")
  @RequirePermission("resort.manage")
  updateConfiguration(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.operations.updateConfiguration(this.resortId(request), request.auth!.userId, body);
  }

  @Get("booking-settings")
  @Version("1")
  @RequirePermission("resort.read")
  bookingSettings(@Req() request: AuthenticatedRequest) {
    return this.operations.bookingSettings(this.resortId(request));
  }

  @Patch("booking-settings")
  @Version("1")
  @RequirePermission("resort.manage")
  updateBookingSettings(
    @Req() request: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    return this.operations.updateBookingSettings(
      this.resortId(request),
      request.auth!.userId,
      body,
    );
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}
