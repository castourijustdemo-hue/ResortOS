import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { ReportsController } from "./reports.controller";
import { ReportsExporter } from "./reports.exporter";
import { ReportsService } from "./reports.service";

@Module({
  imports: [AuthModule, PlatformModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportsExporter],
})
export class ReportsModule {}
