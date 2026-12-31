import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import { environmentValidation } from "./config/env.validation";
import { DatabaseModule } from "./common/database/database.module";
import { QueueModule } from "./common/queue/queue.module";
import { CorrelationIdMiddleware } from "./common/request-context/correlation-id.middleware";
import { HealthModule } from "./health/health.module";
import { AuthModule } from "./auth/auth.module";
import { TenantModule } from "./tenant/tenant.module";
import { WebsiteModule } from "./website/website.module";
import { OperationsModule } from "./operations/operations.module";
import { CrmModule } from "./crm/crm.module";
import { BookingModule } from "./booking/booking.module";
import { PaymentsModule } from "./payments/payments.module";
import { CommunicationsModule } from "./communications/communications.module";
import { OtaModule } from "./ota/ota.module";
import { GuestPortalModule } from "./guest-portal/guest-portal.module";
import { AutomationModule } from "./automation/automation.module";
import { AiConciergeModule } from "./ai-concierge/ai-concierge.module";
import { ReportsModule } from "./reports/reports.module";
import { PlatformModule } from "./platform/platform.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => environmentValidation.validate(config).value,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? "info",
        redact: {
          paths: ["req.headers.authorization", "req.headers.cookie", "req.headers['x-api-key']"],
          censor: "[REDACTED]",
        },
      },
    }),
    DatabaseModule,
    QueueModule,
    HealthModule,
    AuthModule,
    TenantModule,
    WebsiteModule,
    OperationsModule,
    CrmModule,
    BookingModule,
    PaymentsModule,
    CommunicationsModule,
    OtaModule,
    GuestPortalModule,
    AutomationModule,
    AiConciergeModule,
    ReportsModule,
    PlatformModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes("*");
  }
}
