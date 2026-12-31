import { BadRequestException, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../common/database/prisma.service";
import { HousekeepingMaintenanceService } from "./housekeeping-maintenance.service";

describe("HousekeepingMaintenanceService", () => {
  let service: HousekeepingMaintenanceService;
  let prisma: {
    room: { findFirst: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    housekeepingTask: { findFirst: jest.Mock; create: jest.Mock; update: jest.Mock };
    maintenanceTask: { create: jest.Mock };
    userRole: { findFirst: jest.Mock };
    bookingItem: { findFirst: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      room: {
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue({ id: "room-a", housekeepingStatus: "clean" }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      housekeepingTask: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      maintenanceTask: { create: jest.fn() },
      userRole: { findFirst: jest.fn() },
      bookingItem: { findFirst: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(async (callback: (tx: typeof prisma) => unknown) => callback(prisma)),
    };
    service = new HousekeepingMaintenanceService(prisma as unknown as PrismaService);
  });

  it("updates housekeeping state without changing room bookable status", async () => {
    prisma.room.findFirst.mockResolvedValue({
      id: "room-a",
      housekeepingStatus: "dirty",
      status: "available",
    });

    await service.setHousekeepingRoomStatus("resort-a", "room-a", "staff-a", "clean");

    expect(prisma.room.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "room-a", resortId: "resort-a" }),
      }),
    );
    expect(prisma.room.update).toHaveBeenCalledWith({
      where: { id: "room-a" },
      data: { housekeepingStatus: "clean" },
    });
    expect(prisma.room.update.mock.calls[0][0].data).not.toHaveProperty("status");
  });

  it("does not create housekeeping work for a room outside the current resort", async () => {
    prisma.room.findFirst.mockResolvedValue(null);

    await expect(
      service.createHousekeepingTask("resort-a", "staff-a", { roomId: "other-room" }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.room.findFirst.mock.calls[0][0].where.resortId).toBe("resort-a");
    expect(prisma.housekeepingTask.create).not.toHaveBeenCalled();
  });

  it("requires completion notes before completing housekeeping work", async () => {
    prisma.housekeepingTask.findFirst.mockResolvedValue({
      id: "task-a",
      resortId: "resort-a",
      roomId: "room-a",
      taskType: "routine",
      status: "in_progress",
      completionNotes: null,
    });

    await expect(
      service.updateHousekeepingTask("resort-a", "task-a", "staff-a", { status: "completed" }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.housekeepingTask.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("completion updates housekeeping readiness without writing bookable room status", async () => {
    prisma.housekeepingTask.findFirst.mockResolvedValue({
      id: "task-a",
      resortId: "resort-a",
      roomId: "room-a",
      taskType: "routine",
      status: "in_progress",
      completionNotes: null,
    });
    prisma.housekeepingTask.update.mockResolvedValue({ id: "task-a", status: "completed" });

    await service.updateHousekeepingTask("resort-a", "task-a", "staff-a", {
      status: "completed",
      completionNotes: "Room cleaned and inspected",
    });

    expect(prisma.room.update).toHaveBeenCalledWith({
      where: { id: "room-a" },
      data: { housekeepingStatus: "clean" },
    });
    expect(prisma.room.update.mock.calls[0][0].data).not.toHaveProperty("status");
  });

  it("only removes a room from bookable capacity when maintenance explicitly blocks it", async () => {
    prisma.room.findFirst.mockResolvedValue({ id: "room-a" });
    prisma.maintenanceTask.create.mockResolvedValue({
      id: "maintenance-a",
      room: { id: "room-a", status: "available" },
    });

    await service.createMaintenanceTask("resort-a", "staff-a", {
      roomId: "room-a",
      title: "Repair window",
      description: "Repair the window latch",
      blocksRoom: true,
    });

    expect(prisma.room.updateMany).toHaveBeenCalledWith({
      where: { id: "room-a", resortId: "resort-a", status: { not: "out_of_order" } },
      data: { status: "maintenance" },
    });
  });

  it("leaves room availability unchanged for maintenance work that does not block capacity", async () => {
    prisma.room.findFirst.mockResolvedValue({ id: "room-a" });
    prisma.maintenanceTask.create.mockResolvedValue({
      id: "maintenance-a",
      room: { id: "room-a", status: "available" },
    });

    await service.createMaintenanceTask("resort-a", "staff-a", {
      roomId: "room-a",
      title: "Check window",
      description: "Inspect the window latch",
      blocksRoom: false,
    });

    expect(prisma.room.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a housekeeping assignment to a user without resort department access", async () => {
    prisma.room.findFirst.mockResolvedValue({ id: "room-a" });
    prisma.userRole.findFirst.mockResolvedValue(null);

    await expect(
      service.createHousekeepingTask("resort-a", "staff-a", {
        roomId: "room-a",
        assignedToUserId: "staff-from-another-resort",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.userRole.findFirst.mock.calls[0][0].where).toEqual(
      expect.objectContaining({
        resortId: "resort-a",
        userId: "staff-from-another-resort",
      }),
    );
    expect(prisma.housekeepingTask.create).not.toHaveBeenCalled();
  });
});
