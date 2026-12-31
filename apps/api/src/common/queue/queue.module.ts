import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";

export const FOUNDATION_QUEUE = "foundation";
export const BOOKING_QUEUE = "booking";
export const CRM_QUEUE = "crm";
export const COMMUNICATION_QUEUE = "communications";
export const INVENTORY_SYNC_QUEUE = "inventory-sync";
export const AUTOMATION_QUEUE = "automation";
export const AI_CONCIERGE_QUEUE = "ai-concierge";

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          url: config.getOrThrow<string>("REDIS_URL"),
        },
      }),
    }),
    BullModule.registerQueue(
      { name: FOUNDATION_QUEUE },
      { name: BOOKING_QUEUE },
      { name: CRM_QUEUE },
      { name: COMMUNICATION_QUEUE },
      { name: INVENTORY_SYNC_QUEUE },
      { name: AUTOMATION_QUEUE },
      { name: AI_CONCIERGE_QUEUE },
    ),
  ],
  exports: [BullModule],
})
export class QueueModule {}
