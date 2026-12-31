import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { OperationsController } from "./operations.controller";
import { OperationsService } from "./operations.service";
import { HousekeepingMaintenanceService } from "./housekeeping-maintenance.service";
import { CrmModule } from "../crm/crm.module";

@Module({
  imports: [AuthModule, PlatformModule, CrmModule],
  controllers: [OperationsController],
  providers: [OperationsService, HousekeepingMaintenanceService],
})
export class OperationsModule {}
