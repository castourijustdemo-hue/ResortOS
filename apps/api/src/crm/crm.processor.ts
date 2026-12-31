import { OnModuleInit } from "@nestjs/common";
import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { CRM_QUEUE } from "../common/queue/queue.module";
import { registerRecurringJob } from "../common/queue/queue-scheduler";
import { CrmService } from "./crm.service";

@Processor(CRM_QUEUE)
export class CrmProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(CRM_QUEUE) private readonly queue: Queue,
    private readonly crm: CrmService,
  ) {
    super();
  }

  onModuleInit(): void {
    registerRecurringJob(
      this.queue,
      "apply-configured-guest-retention",
      86_400_000,
      "apply-configured-guest-retention",
    );
  }

  async process(job: Job): Promise<number> {
    if (job.name !== "apply-configured-guest-retention") {
      throw new Error(`Unsupported CRM queue job: ${job.name}`);
    }
    return this.crm.applyRetentionPolicies();
  }
}
