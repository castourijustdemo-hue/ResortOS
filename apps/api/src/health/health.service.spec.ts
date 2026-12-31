import { HealthService } from "./health.service";

describe("HealthService", () => {
  it("reports ready when database and Redis are healthy", async () => {
    const prisma = { isHealthy: jest.fn().mockResolvedValue(true) };
    const queue = { isHealthy: jest.fn().mockResolvedValue(true) };
    const service = new HealthService(prisma as never, queue as never);

    await expect(service.getReadiness()).resolves.toEqual({
      status: "ready",
      checks: { database: "ok", redis: "ok" },
    });
  });

  it("reports degraded when a dependency fails", async () => {
    const prisma = { isHealthy: jest.fn().mockRejectedValue(new Error("db")) };
    const queue = { isHealthy: jest.fn().mockResolvedValue(true) };
    const service = new HealthService(prisma as never, queue as never);

    await expect(service.getReadiness()).resolves.toEqual({
      status: "degraded",
      checks: { database: "error", redis: "ok" },
    });
  });
});
