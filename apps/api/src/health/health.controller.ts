import { Controller, Get, HttpException, HttpStatus } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { HealthService } from "./health.service";

@ApiTags("health")
@Controller({
  path: "health",
  version: "1",
})
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get("live")
  @ApiOperation({ summary: "Check process liveness" })
  getLiveness(): { status: "ok" } {
    return { status: "ok" };
  }

  @Get("ready")
  @ApiOperation({ summary: "Check database and Redis readiness" })
  async getReadiness(): Promise<{
    status: "ready" | "degraded";
    checks: { database: "ok" | "error"; redis: "ok" | "error" };
  }> {
    const result = await this.healthService.getReadiness();
    if (result.status !== "ready") {
      throw new HttpException(result, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
