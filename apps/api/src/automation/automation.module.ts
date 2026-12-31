import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { QueueModule } from "../common/queue/queue.module";
import { CommunicationsModule } from "../communications/communications.module";
import { AutomationController } from "./automation.controller";
import { AutomationProcessor } from "./automation.processor";
import { AutomationService } from "./automation.service";

@Module({
  imports: [AuthModule, PlatformModule, QueueModule, CommunicationsModule],
  controllers: [AutomationController],
  providers: [AutomationService, AutomationProcessor],
  exports: [AutomationService],
})
export class AutomationModule {}
