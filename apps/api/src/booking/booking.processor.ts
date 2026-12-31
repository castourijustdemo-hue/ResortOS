import { OnModuleInit } from "@nestjs/common";
import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { BOOKING_QUEUE } from "../common/queue/queue.module";
import { registerRecurringJob } from "../common/queue/queue-scheduler";
import { BookingService } from "./booking.service";

@Processor(BOOKING_QUEUE)
export class BookingProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(BOOKING_QUEUE) private readonly queue: Queue,
    private readonly booking: BookingService,
  ) {
    super();
  }

  onModuleInit(): void {
    registerRecurringJob(this.queue, "expire-inventory-holds", 60_000, "expire-inventory-holds");
  }

  async process(job: Job): Promise<number> {
    if (job.name !== "expire-inventory-holds") {
      throw new Error(`Unsupported booking queue job: ${job.name}`);
    }
    return this.booking.releaseExpiredHolds();
  }
}
