import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { QueueModule } from "../common/queue/queue.module";
import {
  CommunicationsController,
  CommunicationWebhookController,
} from "./communications.controller";
import { CommunicationsProcessor } from "./communications.processor";
import { CommunicationProviderClient } from "./communication-provider.client";
import { CommunicationsService } from "./communications.service";
import { PlatformModule } from "../platform/platform.module";

@Module({
  imports: [AuthModule, QueueModule, PlatformModule],
  controllers: [CommunicationsController, CommunicationWebhookController],
  providers: [CommunicationsService, CommunicationsProcessor, CommunicationProviderClient],
  exports: [CommunicationsService],
})
export class CommunicationsModule {}
