import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { AuthModule } from "../auth/auth.module";
import { PlatformModule } from "../platform/platform.module";
import { PaymentOperationsController, PaymentsController } from "./payments.controller";
import { PaymentProviderClient } from "./payment-provider.client";
import { PaymentsService } from "./payments.service";

@Module({
  imports: [AuthModule, PlatformModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }])],
  controllers: [PaymentsController, PaymentOperationsController],
  providers: [PaymentsService, PaymentProviderClient],
})
export class PaymentsModule {}
