import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { CommunicationsModule } from "../communications/communications.module";
import { PlatformModule } from "../platform/platform.module";
import { GuestPortalController } from "./guest-portal.controller";
import { GuestPortalService } from "./guest-portal.service";

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 30 }]),
    CommunicationsModule,
    PlatformModule,
  ],
  controllers: [GuestPortalController],
  providers: [GuestPortalService],
})
export class GuestPortalModule {}
