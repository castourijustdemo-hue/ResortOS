import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Req,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { ResortProjection } from "./resort.repository";
import { ResortService } from "./resort.service";

@ApiTags("resorts")
@Controller("resorts")
@UseGuards(SessionGuard, PermissionGuard)
export class ResortController {
  constructor(private readonly service: ResortService) {}

  @Get(":id")
  @Version("1")
  @RequirePermission("resort.read")
  @ApiOperation({ summary: "Read the authenticated resort" })
  async getById(
    @Param("id") requestedResortId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<ResortProjection> {
    if (request.auth!.scope !== "resort" || !request.auth!.resortId) {
      throw new ForbiddenException("Resort staff scope required");
    }
    return this.service.getById(request.auth!.resortId, requestedResortId);
  }
}
