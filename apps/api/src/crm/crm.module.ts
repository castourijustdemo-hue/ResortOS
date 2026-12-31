import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { QueueModule } from "../common/queue/queue.module";
import { CrmController, CrmPublicController } from "./crm.controller";
import { CrmProcessor } from "./crm.processor";
import { CrmService } from "./crm.service";

@Module({
  imports: [
    AuthModule,
    PlatformModule,
    QueueModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }]),
  ],
  controllers: [CrmController, CrmPublicController],
  providers: [CrmService, CrmProcessor],
  exports: [CrmService, AuthModule],
})
export class CrmModule {}
