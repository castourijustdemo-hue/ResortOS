import { InjectQueue } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { Queue } from "bullmq";
import { FOUNDATION_QUEUE } from "./queue.module";

const REDIS_HEALTH_TIMEOUT_MS = 2_000;

@Injectable()
export class QueueService {
  constructor(@InjectQueue(FOUNDATION_QUEUE) private readonly queue: Queue) {}

  async isHealthy(): Promise<boolean> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.queue.client.then((client) => client.get("__castouri_health__")),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error("Redis health check timed out")),
            REDIS_HEALTH_TIMEOUT_MS,
          );
        }),
      ]);
      return true;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async enqueueHealthCheck(): Promise<void> {
    await this.queue.add("health-check", {
      requestedAt: new Date().toISOString(),
    });
  }
}
