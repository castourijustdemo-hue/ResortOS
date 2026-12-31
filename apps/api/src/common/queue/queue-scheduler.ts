import { Logger } from "@nestjs/common";
import { Queue } from "bullmq";

const logger = new Logger("QueueScheduler");

export function registerRecurringJob(
  queue: Queue,
  schedulerId: string,
  every: number,
  name: string,
): void {
  void Promise.resolve()
    .then(() => queue.upsertJobScheduler(schedulerId, { every }, { name, data: {} }))
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`Failed to register recurring job "${name}" (${schedulerId}): ${message}`);
    });
}
