import { Module } from "@nestjs/common";
import { QueueModule } from "../common/queue/queue.module";
import { QueueService } from "../common/queue/queue.service";
import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";

@Module({
  imports: [QueueModule],
  providers: [HealthService, QueueService],
  controllers: [HealthController],
  exports: [HealthService],
})
export class HealthModule {}
