import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { DatabaseModule } from "../common/database/database.module";
import { HealthModule } from "../health/health.module";
import { ModuleEntitlementGuard } from "./module-entitlement.guard";
import { PlatformController } from "./platform.controller";
import { ResortSubscriptionController } from "./resort-subscription.controller";
import { PlatformService } from "./platform.service";

@Module({
  imports: [AuthModule, DatabaseModule, HealthModule],
  controllers: [PlatformController, ResortSubscriptionController],
  providers: [PlatformService, ModuleEntitlementGuard],
  exports: [ModuleEntitlementGuard, PlatformService],
})
export class PlatformModule {}
