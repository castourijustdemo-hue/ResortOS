import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ResortController } from "./resort.controller";
import { ResortRepository } from "./resort.repository";
import { ResortService } from "./resort.service";
import { TenantContextService } from "./tenant-context.service";

@Module({
  imports: [AuthModule],
  controllers: [ResortController],
  providers: [TenantContextService, ResortRepository, ResortService],
  exports: [TenantContextService],
})
export class TenantModule {}
