import { QueueService } from "./queue.service";

describe("QueueService", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("bounds health checks when Redis does not connect", async () => {
    jest.useFakeTimers();
    const queue = {
      get client() {
        return new Promise(() => {});
      },
    };
    const service = new QueueService(queue as never);
    const result = service.isHealthy();
    const assertion = expect(result).rejects.toThrow("Redis health check timed out");

    await jest.advanceTimersByTimeAsync(2_000);
    await assertion;
  });
});
