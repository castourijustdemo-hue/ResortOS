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
  Query,
  Req,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { InventorySyncService } from "./inventory-sync.service";
import { OtaService } from "./ota.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("resort-ota")
@Controller("ota")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireModule("ota_channel_management")
export class OtaController {
  constructor(
    private readonly ota: OtaService,
    private readonly inventorySync: InventorySyncService,
  ) {}

  @Get("channels")
  @Version("1")
  @RequirePermission("ota.read")
  @ApiOperation({ summary: "List OTA channel providers and onboarding requirements" })
  channels() {
    return this.ota.listChannels();
  }

  @Get("connections")
  @Version("1")
  @RequirePermission("ota.read")
  connections(@Req() request: AuthenticatedRequest) {
    return this.ota.listConnections(this.resortId(request));
  }

  @Get("inventory-sync")
  @Version("1")
  @RequirePermission("ota.read")
  @ApiOperation({ summary: "Show central inventory and OTA synchronization status" })
  inventorySyncDashboard(@Req() request: AuthenticatedRequest) {
    return this.inventorySync.dashboard(this.resortId(request));
  }

  @Post("connections")
  @Version("1")
  @RequirePermission("ota.manage")
  @ApiOperation({ summary: "Record a resort's OTA partner-access request" })
  createConnection(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.ota.createConnectionRequest(this.resortId(request), request.auth!.userId, body);
  }

  @Patch("connections/:connectionId")
  @Version("1")
  @RequirePermission("ota.manage")
  updateConnection(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.ota.updateConnectionRequest(
      this.resortId(request),
      request.auth!.userId,
      connectionId,
      body,
    );
  }

  @Post("connections/:connectionId/credentials")
  @Version("1")
  @RequirePermission("ota.manage")
  @ApiOperation({ summary: "Store provider credentials encrypted for this resort connection" })
  configureCredentials(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.ota.configureConnectionCredentials(
      this.resortId(request),
      request.auth!.userId,
      connectionId,
      body,
    );
  }

  @Post("connections/:connectionId/test")
  @Version("1")
  @RequirePermission("ota.sync")
  @ApiOperation({ summary: "Verify Booking.com test credentials and a linked test property" })
  testConnection(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.ota.testBookingComConnection(
      this.resortId(request),
      request.auth!.userId,
      connectionId,
      body.propertyId,
    );
  }

  @Get("connections/:connectionId/mapping-options")
  @Version("1")
  @RequirePermission("ota.read")
  mappingOptions(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
  ) {
    return this.ota.listMappingOptions(this.resortId(request), connectionId);
  }

  @Post("connections/:connectionId/properties")
  @Version("1")
  @RequirePermission("ota.manage")
  createPropertyReference(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.ota.createPropertyReference(
      this.resortId(request),
      request.auth!.userId,
      connectionId,
      body,
    );
  }

  @Post("connections/:connectionId/room-mappings")
  @Version("1")
  @RequirePermission("ota.manage")
  createRoomMapping(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.ota.createRoomMapping(
      this.resortId(request),
      request.auth!.userId,
      connectionId,
      body,
    );
  }

  @Delete("room-mappings/:mappingId")
  @Version("1")
  @RequirePermission("ota.manage")
  deleteRoomMapping(@Req() request: AuthenticatedRequest, @Param("mappingId") mappingId: string) {
    return this.ota.deleteMapping(this.resortId(request), request.auth!.userId, "room", mappingId);
  }

  @Post("connections/:connectionId/rate-mappings")
  @Version("1")
  @RequirePermission("ota.manage")
  createRateMapping(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.ota.createRateMapping(
      this.resortId(request),
      request.auth!.userId,
      connectionId,
      body,
    );
  }

  @Delete("rate-mappings/:mappingId")
  @Version("1")
  @RequirePermission("ota.manage")
  deleteRateMapping(@Req() request: AuthenticatedRequest, @Param("mappingId") mappingId: string) {
    return this.ota.deleteMapping(this.resortId(request), request.auth!.userId, "rate", mappingId);
  }

  @Get("connections/:connectionId/activity")
  @Version("1")
  @RequirePermission("ota.read")
  activity(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Query("limit") limit?: string,
  ) {
    return this.ota.activity(this.resortId(request), connectionId, limit);
  }

  @Post("connections/:connectionId/sync/:syncType")
  @Version("1")
  @RequirePermission("ota.sync")
  @ApiOperation({
    summary: "Request a manual OTA sync; unavailable until an approved connector exists",
  })
  sync(
    @Req() request: AuthenticatedRequest,
    @Param("connectionId") connectionId: string,
    @Param("syncType") syncType: string,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    return this.ota.requestManualSync(
      this.resortId(request),
      connectionId,
      syncType,
      idempotencyKey,
    );
  }

  private resortId(request: AuthenticatedRequest): string {
    const resortId = request.auth?.scope === "resort" ? request.auth.resortId : undefined;
    if (!resortId) throw new ForbiddenException("Resort-scoped authentication is required");
    return resortId;
  }
}
