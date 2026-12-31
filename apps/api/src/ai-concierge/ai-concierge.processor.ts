import { OnModuleInit } from "@nestjs/common";
import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { AI_CONCIERGE_QUEUE } from "../common/queue/queue.module";
import { registerRecurringJob } from "../common/queue/queue-scheduler";
import { AiConciergeService } from "./ai-concierge.service";

@Processor(AI_CONCIERGE_QUEUE)
export class AiConciergeProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(AI_CONCIERGE_QUEUE) private readonly queue: Queue,
    private readonly concierge: AiConciergeService,
  ) {
    super();
  }

  onModuleInit(): void {
    registerRecurringJob(
      this.queue,
      "purge-ai-concierge-conversations",
      60 * 60 * 1000,
      "purge-ai-concierge-conversations",
    );
  }

  async process(job: Job): Promise<number> {
    if (job.name !== "purge-ai-concierge-conversations") {
      throw new Error(`Unsupported AI concierge queue job: ${job.name}`);
    }
    return this.concierge.purgeExpiredConversations();
  }
}
