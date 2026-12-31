import { Worker } from "bullmq";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  throw new Error("REDIS_URL is required");
}

const worker = new Worker(
  "foundation",
  async (job) => {
    if (job.name !== "health-check") {
      throw new Error(`Unsupported foundation job: ${job.name}`);
    }

    console.log(
      JSON.stringify({
        level: "info",
        message: "Foundation queue job completed",
        jobId: job.id,
        requestedAt: job.data.requestedAt,
      }),
    );
  },
  {
    connection: { url: redisUrl },
  },
);

worker.on("ready", () => {
  console.log(
    JSON.stringify({
      level: "info",
      message: "Foundation worker ready",
    }),
  );
});

worker.on("failed", (job, error) => {
  console.error(
    JSON.stringify({
      level: "error",
      message: "Foundation queue job failed",
      jobId: job?.id,
      error: error.message,
    }),
  );
});

const shutdown = async (): Promise<void> => {
  await worker.close();
  process.exit(0);
};

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
