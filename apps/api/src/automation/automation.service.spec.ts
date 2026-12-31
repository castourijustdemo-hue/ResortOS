import { BadRequestException } from "@nestjs/common";
import { AutomationService } from "./automation.service";

describe("AutomationService", () => {
  let service: AutomationService;
  let prisma: Record<string, unknown>;
  let queue: { add: jest.Mock };
  let communications: { enqueueAutomationMessage: jest.Mock };
  let tx: {
    automationWorkflow: { create: jest.Mock };
    automationWorkflowVersion: { create: jest.Mock };
    auditLog: { create: jest.Mock };
  };

  beforeEach(() => {
    queue = { add: jest.fn().mockResolvedValue({}) };
    communications = { enqueueAutomationMessage: jest.fn() };
    tx = {
      automationWorkflow: {
        create: jest.fn().mockResolvedValue({
          id: "workflow-a",
          resortId: "resort-a",
          name: "Test",
          triggerType: "new_booking",
          status: "draft",
          version: 1,
        }),
      },
      automationWorkflowVersion: { create: jest.fn().mockResolvedValue({}) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      $transaction: jest.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
      automationWorkflow: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: "default-workflow" }),
        findMany: jest.fn(),
      },
    };
    service = new AutomationService(prisma as never, communications as never, queue as never);
  });

  it("validates a node graph and stores its initial immutable version", async () => {
    const workflow = await service.createWorkflow("resort-a", "user-a", {
      name: "Confirm bookings",
      definition: {
        trigger: { type: "new_booking", config: {} },
        startNodeId: "email",
        nodes: [
          {
            id: "email",
            type: "action",
            action: "send_email",
            config: { templateCode: "booking_confirmation" },
          },
        ],
      },
    });

    expect(workflow.status).toBe("draft");
    expect(tx.automationWorkflowVersion.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-a",
          workflowId: "workflow-a",
          version: 1,
        }),
      }),
    );
  });

  it("creates the ten starter workflows as drafts with version one", async () => {
    const workflows = prisma.automationWorkflow as {
      create: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
    };
    workflows.findUnique.mockResolvedValue(null);
    workflows.findMany.mockResolvedValue([]);

    await service.listWorkflows("resort-a");

    expect(workflows.create).toHaveBeenCalledTimes(10);
    for (const [call] of workflows.create.mock.calls) {
      expect(call.data.status).toBe("draft");
      expect(call.data.versions.create.version).toBe(1);
    }
  });

  it("rejects cyclic workflow graphs before writing them", async () => {
    await expect(
      service.createWorkflow("resort-a", "user-a", {
        name: "Cycle",
        definition: {
          trigger: { type: "new_booking", config: {} },
          startNodeId: "one",
          nodes: [
            { id: "one", type: "delay", config: { minutes: 5 }, nextNodeId: "two" },
            { id: "two", type: "delay", config: { minutes: 5 }, nextNodeId: "one" },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.automationWorkflow.create).not.toHaveBeenCalled();
  });

  it("dry-runs conditional branches without enqueuing messages or other actions", async () => {
    const definition = {
      trigger: { type: "payment_received", config: {} },
      startNodeId: "paid-check",
      nodes: [
        {
          id: "paid-check",
          type: "condition",
          config: { field: "booking.paymentStatus", operator: "eq", value: "paid" },
          trueNodeId: "send",
          falseNodeId: "end",
        },
        {
          id: "send",
          type: "action",
          action: "send_email",
          config: { templateCode: "payment_confirmation" },
        },
        {
          id: "end",
          type: "action",
          action: "create_staff_notification",
          config: { title: "Check payment" },
        },
      ],
    };
    (prisma.automationWorkflow as { findFirst: jest.Mock }).findFirst.mockResolvedValue({
      id: "workflow-a",
      resortId: "resort-a",
      definition,
      version: 3,
    });

    const result = await service.testWorkflow("resort-a", "workflow-a", {
      triggerPayload: { booking: { paymentStatus: "paid" } },
    });

    expect(result.dryRun).toBe(true);
    expect(result.sideEffectsPerformed).toBe(false);
    expect(result.path.map(({ nodeId }) => nodeId)).toEqual(["paid-check", "send"]);
    expect(queue.add).not.toHaveBeenCalled();
    expect(communications.enqueueAutomationMessage).not.toHaveBeenCalled();
    expect(
      (prisma.automationWorkflow as { findFirst: jest.Mock }).findFirst.mock.calls[0][0].where,
    ).toEqual({ id: "workflow-a", resortId: "resort-a", deletedAt: null });
  });
});
