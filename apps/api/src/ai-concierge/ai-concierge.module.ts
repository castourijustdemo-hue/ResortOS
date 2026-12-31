import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { DatabaseModule } from "../common/database/database.module";
import { QueueModule } from "../common/queue/queue.module";
import { BookingModule } from "../booking/booking.module";
import { AiConciergeController, AiConciergeOperationsController } from "./ai-concierge.controller";
import { AiConciergeProcessor } from "./ai-concierge.processor";
import { AiConciergeService } from "./ai-concierge.service";

@Module({
  imports: [AuthModule, DatabaseModule, BookingModule, PlatformModule, QueueModule],
  controllers: [AiConciergeController, AiConciergeOperationsController],
  providers: [AiConciergeService, AiConciergeProcessor],
})
export class AiConciergeModule {}
