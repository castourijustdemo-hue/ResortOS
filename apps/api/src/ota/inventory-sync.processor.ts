import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { OnModuleInit } from "@nestjs/common";
import { Job, Queue } from "bullmq";
import { INVENTORY_SYNC_QUEUE } from "../common/queue/queue.module";
import { registerRecurringJob } from "../common/queue/queue-scheduler";
import { InventorySyncService } from "./inventory-sync.service";

@Processor(INVENTORY_SYNC_QUEUE)
export class InventorySyncProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(INVENTORY_SYNC_QUEUE) private readonly queue: Queue,
    private readonly inventorySync: InventorySyncService,
  ) {
    super();
  }

  onModuleInit(): void {
    registerRecurringJob(
      this.queue,
      "dispatch-inventory-sync-outbox",
      15_000,
      "dispatch-inventory-sync-outbox",
    );
  }

  async process(job: Job): Promise<number> {
    if (job.name !== "dispatch-inventory-sync-outbox") {
      throw new Error(`Unsupported inventory sync queue job: ${job.name}`);
    }
    return this.inventorySync.processPendingOutbox();
  }
}
