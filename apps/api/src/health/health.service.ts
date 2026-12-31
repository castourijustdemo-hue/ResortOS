import { Injectable } from "@nestjs/common";
import { PrismaService } from "../common/database/prisma.service";
import { QueueService } from "../common/queue/queue.service";

type ReadinessResult = {
  status: "ready" | "degraded";
  checks: { database: "ok" | "error"; redis: "ok" | "error" };
};

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
  ) {}

  async getReadiness(): Promise<ReadinessResult> {
    const [database, redis] = await Promise.all([
      this.prisma.isHealthy().then(
        () => "ok" as const,
        () => "error" as const,
      ),
      this.queue.isHealthy().then(
        () => "ok" as const,
        () => "error" as const,
      ),
    ]);

    return {
      status: database === "ok" && redis === "ok" ? "ready" : "degraded",
      checks: { database, redis },
    };
  }
}
