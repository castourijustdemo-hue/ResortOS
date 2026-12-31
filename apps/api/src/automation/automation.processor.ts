import { OnModuleInit } from "@nestjs/common";
import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { AUTOMATION_QUEUE } from "../common/queue/queue.module";
import { registerRecurringJob } from "../common/queue/queue-scheduler";
import { AutomationService } from "./automation.service";

@Processor(AUTOMATION_QUEUE)
export class AutomationProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(AUTOMATION_QUEUE) private readonly queue: Queue,
    private readonly automation: AutomationService,
  ) {
    super();
  }

  onModuleInit(): void {
    registerRecurringJob(this.queue, "scan-automation-events", 60_000, "scan-events");
  }

  async process(job: Job<{ eventId?: string; executionId?: string }>): Promise<number | void> {
    if (job.name === "scan-events") return this.automation.scanEvents();
    if (job.name === "dispatch-event" && job.data.eventId) {
      await this.automation.dispatchEvent(job.data.eventId);
      return;
    }
    if (job.name === "execute" && job.data.executionId) {
      await this.automation.execute(job.data.executionId);
      return;
    }
    throw new Error(`Unsupported automation queue job: ${job.name}`);
  }
}
