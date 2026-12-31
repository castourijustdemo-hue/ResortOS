import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { QueueModule } from "../common/queue/queue.module";
import { CrmModule } from "../crm/crm.module";
import { BookingController, ManualBookingController } from "./booking.controller";
import { BookingProcessor } from "./booking.processor";
import { BookingService } from "./booking.service";

@Module({
  imports: [AuthModule, PlatformModule, QueueModule, CrmModule],
  controllers: [BookingController, ManualBookingController],
  providers: [BookingService, BookingProcessor],
  exports: [BookingService],
})
export class BookingModule {}
