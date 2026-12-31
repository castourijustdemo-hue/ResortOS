import { OnModuleInit } from "@nestjs/common";
import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { COMMUNICATION_QUEUE } from "../common/queue/queue.module";
import { registerRecurringJob } from "../common/queue/queue-scheduler";
import { CommunicationsService } from "./communications.service";

@Processor(COMMUNICATION_QUEUE)
export class CommunicationsProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(COMMUNICATION_QUEUE) private readonly queue: Queue,
    private readonly communications: CommunicationsService,
  ) {
    super();
  }

  onModuleInit(): void {
    registerRecurringJob(this.queue, "scan-communication-events", 60_000, "scan-events");
  }

  async process(job: Job<{ notificationId?: string }>): Promise<number | void> {
    if (job.name === "scan-events") return this.communications.scanEvents();
    if (job.name !== "deliver" || !job.data.notificationId) {
      throw new Error(`Unsupported communication queue job: ${job.name}`);
    }
    await this.communications.processDelivery(job.data.notificationId, job.attemptsMade + 1);
  }
}
