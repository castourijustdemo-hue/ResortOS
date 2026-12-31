import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { QueueModule } from "../common/queue/queue.module";
import { OtaController } from "./ota.controller";
import { OtaConnectorRegistry } from "./ota-connector.registry";
import { OtaService } from "./ota.service";
import { BookingComClient } from "./booking-com.client";
import { InventorySyncProcessor } from "./inventory-sync.processor";
import { InventorySyncService } from "./inventory-sync.service";

@Module({
  imports: [AuthModule, PlatformModule, QueueModule],
  controllers: [OtaController],
  providers: [
    OtaConnectorRegistry,
    OtaService,
    BookingComClient,
    InventorySyncService,
    InventorySyncProcessor,
  ],
})
export class OtaModule {}
