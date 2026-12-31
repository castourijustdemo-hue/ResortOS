import {
  Body,
  Controller,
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
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { AutomationService } from "./automation.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("resort-automation")
@Controller("resort-operations/automation")
@UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
@RequireModule("guest_automation")
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get("workflows")
  @Version("1")
  @RequirePermission("automation.read")
  @ApiOperation({ summary: "List resort automation workflows, including starter drafts" })
  workflows(@Req() request: AuthenticatedRequest) {
    return this.automation.listWorkflows(this.resortId(request));
  }

  @Post("workflows")
  @Version("1")
  @RequirePermission("automation.manage")
  createWorkflow(@Req() request: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.automation.createWorkflow(this.resortId(request), request.auth!.userId, body);
  }

  @Patch("workflows/:id")
  @Version("1")
  @RequirePermission("automation.manage")
  updateWorkflow(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.automation.updateWorkflow(this.resortId(request), request.auth!.userId, id, body);
  }

  @Get("workflows/:id/versions")
  @Version("1")
  @RequirePermission("automation.read")
  versions(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.automation.versions(this.resortId(request), id);
  }

  @Post("workflows/:id/activate")
  @Version("1")
  @RequirePermission("automation.manage")
  activate(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.automation.setWorkflowStatus(
      this.resortId(request),
      request.auth!.userId,
      id,
      "active",
    );
  }

  @Post("workflows/:id/pause")
  @Version("1")
  @RequirePermission("automation.manage")
  pause(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.automation.setWorkflowStatus(
      this.resortId(request),
      request.auth!.userId,
      id,
      "paused",
    );
  }

  @Post("workflows/:id/test")
  @Version("1")
  @RequirePermission("automation.manage")
  @ApiOperation({ summary: "Validate and dry-run a workflow without performing side effects" })
  testWorkflow(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.automation.testWorkflow(this.resortId(request), id, body);
  }

  @Get("executions")
  @Version("1")
  @RequirePermission("automation.read")
  executions(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
    return this.automation.executionHistory(this.resortId(request), query);
  }

  @Post("executions/:id/retry")
  @Version("1")
  @RequirePermission("automation.manage")
  retryExecution(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.automation.retryExecution(this.resortId(request), request.auth!.userId, id);
  }

  @Get("staff-tasks")
  @Version("1")
  @RequirePermission("automation.read")
  staffTasks(@Req() request: AuthenticatedRequest, @Query("status") status?: string) {
    return this.automation.listStaffTasks(this.resortId(request), status);
  }

  @Patch("staff-tasks/:id")
  @Version("1")
  @RequirePermission("automation.manage")
  updateStaffTask(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.automation.updateStaffTask(
      this.resortId(request),
      request.auth!.userId,
      id,
      body.status,
    );
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}
