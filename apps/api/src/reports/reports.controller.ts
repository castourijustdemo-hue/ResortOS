import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  Res,
  UseGuards,
  Version,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { ReportsExporter } from "./reports.exporter";
import { ReportsService } from "./reports.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("reports")
@Controller("reports")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly exporter: ReportsExporter,
  ) {}

  @Get()
  @Version("1")
  @RequirePermission("reports.read")
  @RequireModule("reports")
  @ApiOperation({ summary: "Read resort-scoped business intelligence reports" })
  getReports(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    return this.reports.build(this.resortId(request), query, this.access(request));
  }

  @Get("export")
  @Version("1")
  @RequirePermission("reports.read")
  @RequireModule("reports")
  @ApiOperation({ summary: "Export resort reports as CSV, XLSX, or PDF" })
  async exportReports(
    @Req() request: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const format = query.format;
    if (format !== "csv" && format !== "xlsx" && format !== "pdf") {
      throw new BadRequestException("Format must be csv, xlsx, or pdf");
    }
    const report = await this.reports.build(this.resortId(request), query, this.access(request));
    const file = await this.exporter.create(report, format);
    const filename = `resort-report-${report.filters.from}-to-${report.filters.to}.${file.extension}`;

    response
      .status(200)
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      })
      .send(file.body);
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }

  private access(request: AuthenticatedRequest) {
    return {
      finance: request.auth!.permissions.includes("reports.finance"),
      staffNames: request.auth!.permissions.includes("staff.read"),
    };
  }
}
