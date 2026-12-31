import { registerRecurringJob } from "./queue-scheduler";

describe("registerRecurringJob", () => {
  it("does not block module initialization while Redis is connecting", async () => {
    const upsertJobScheduler = jest.fn().mockReturnValue(new Promise(() => {}));
    const queue = { upsertJobScheduler };

    expect(registerRecurringJob(queue as never, "scanner", 60_000, "scan")).toBeUndefined();

    await Promise.resolve();
    expect(upsertJobScheduler).toHaveBeenCalledWith(
      "scanner",
      { every: 60_000 },
      { name: "scan", data: {} },
    );
  });
});
