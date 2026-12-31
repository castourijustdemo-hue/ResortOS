import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash, randomUUID } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";

const PRIORITIES = ["low", "normal", "high", "urgent"];
const HOUSEKEEPING_TYPES = ["routine", "checkin_prep", "checkout_cleaning", "deep_clean"];
const HOUSEKEEPING_TASK_STATUSES = ["pending", "assigned", "in_progress", "completed", "cancelled"];
const MAINTENANCE_TASK_STATUSES = ["open", "assigned", "in_progress", "completed", "cancelled"];
const ACTIVE_HOUSEKEEPING_STATUSES = ["pending", "assigned", "in_progress"];
const ACTIVE_MAINTENANCE_STATUSES = ["open", "assigned", "in_progress"];
const HOUSEKEEPING_ROOM_STATUSES = ["dirty", "cleaning", "clean", "inspected"];
const OPERATIONAL_ROOM_STATUSES = ["available", "maintenance", "out_of_order"];
const PHOTO_TYPES = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

function requiredText(value: unknown, label: string, maximum = 180): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${label} is required and must be at most ${maximum} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maximum = 500): string | null {
  if (value === undefined) return null;
  if (value !== null && (typeof value !== "string" || value.trim().length > maximum)) {
    throw new BadRequestException(`${label} must be at most ${maximum} characters`);
  }
  return typeof value === "string" ? value.trim() || null : null;
}

function enumValue(value: unknown, label: string, values: string[]): string {
  const parsed = requiredText(value, label, 40);
  if (!values.includes(parsed)) throw new BadRequestException(`Unsupported ${label.toLowerCase()}`);
  return parsed;
}

function dateValue(value: unknown, label: string): Date {
  if (typeof value !== "string" || !value.trim()) {
    throw new BadRequestException(`${label} must be an ISO date/time`);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new BadRequestException(`${label} is invalid`);
  return date;
}

function optionalDate(value: unknown, label: string): Date | null {
  if (value === undefined || value === null || value === "") return null;
  return dateValue(value, label);
}

function localDate(timezone: string, date = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return new Date(`${values.year}-${values.month}-${values.day}T00:00:00.000Z`);
}

function issueKey(roomId: string | null, title: string): string {
  const normalizedTitle = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return createHash("sha256")
    .update(`${roomId ?? "property"}:${normalizedTitle}`)
    .digest("hex");
}

@Injectable()
export class HousekeepingMaintenanceService {
  constructor(private readonly prisma: PrismaService) {}

  async workboard(resortId: string) {
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { timezone: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    const today = localDate(resort.timezone);
    const now = new Date();
    const [
      arrivals,
      departures,
      roomsRequiringCleaning,
      roomsReadyForCheckin,
      pendingMaintenance,
      overdueHousekeeping,
      overdueMaintenance,
      housekeepingTasks,
      maintenanceTasks,
    ] = await Promise.all([
      this.prisma.booking.count({
        where: {
          resortId,
          deletedAt: null,
          checkIn: today,
          status: { notIn: ["cancelled", "no_show"] },
        },
      }),
      this.prisma.booking.count({
        where: {
          resortId,
          deletedAt: null,
          checkOut: today,
          status: { notIn: ["cancelled", "no_show"] },
        },
      }),
      this.prisma.room.count({
        where: {
          resortId,
          deletedAt: null,
          archivedAt: null,
          housekeepingStatus: { in: ["dirty", "cleaning"] },
        },
      }),
      this.prisma.room.count({
        where: {
          resortId,
          deletedAt: null,
          archivedAt: null,
          housekeepingStatus: "inspected",
          status: "available",
        },
      }),
      this.prisma.maintenanceTask.count({
        where: { resortId, status: { in: ACTIVE_MAINTENANCE_STATUSES } },
      }),
      this.prisma.housekeepingTask.count({
        where: {
          resortId,
          status: { in: ACTIVE_HOUSEKEEPING_STATUSES },
          scheduledFor: { lt: now },
        },
      }),
      this.prisma.maintenanceTask.count({
        where: {
          resortId,
          status: { in: ACTIVE_MAINTENANCE_STATUSES },
          scheduledFor: { lt: now },
        },
      }),
      this.prisma.housekeepingTask.findMany({
        where: {
          resortId,
          status: { in: ACTIVE_HOUSEKEEPING_STATUSES },
          assignedToUserId: { not: null },
        },
        select: {
          assignedToUserId: true,
          assignedTo: { select: { id: true, displayName: true, email: true } },
        },
        take: 1000,
      }),
      this.prisma.maintenanceTask.findMany({
        where: {
          resortId,
          status: { in: ACTIVE_MAINTENANCE_STATUSES },
          assignedToUserId: { not: null },
        },
        select: {
          assignedToUserId: true,
          assignedTo: { select: { id: true, displayName: true, email: true } },
        },
        take: 1000,
      }),
    ]);

    const workload = new Map<
      string,
      { staffId: string; name: string; email: string; housekeeping: number; maintenance: number }
    >();
    for (const [tasks, department] of [
      [housekeepingTasks, "housekeeping"],
      [maintenanceTasks, "maintenance"],
    ] as const) {
      for (const task of tasks) {
        if (!task.assignedTo) continue;
        const row = workload.get(task.assignedTo.id) ?? {
          staffId: task.assignedTo.id,
          name: task.assignedTo.displayName ?? task.assignedTo.email,
          email: task.assignedTo.email,
          housekeeping: 0,
          maintenance: 0,
        };
        row[department] += 1;
        workload.set(task.assignedTo.id, row);
      }
    }

    return {
      today,
      arrivals,
      departures,
      roomsRequiringCleaning,
      roomsReadyForCheckin,
      pendingMaintenance,
      overdueTasks: overdueHousekeeping + overdueMaintenance,
      staffWorkload: [...workload.values()].sort(
        (left, right) =>
          right.housekeeping + right.maintenance - (left.housekeeping + left.maintenance),
      ),
    };
  }

  async rooms(resortId: string) {
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { timezone: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    const today = localDate(resort.timezone);
    const types = await this.prisma.roomType.findMany({
      where: { resortId, deletedAt: null, archivedAt: null },
      include: {
        rooms: {
          where: { deletedAt: null, archivedAt: null },
          orderBy: { roomNumber: "asc" },
          include: {
            bookingItems: {
              where: {
                status: "active",
                checkIn: { lte: today },
                checkOut: { gt: today },
                booking: { deletedAt: null, status: { in: ["checked_in", "in_house"] } },
              },
              select: { id: true },
            },
          },
        },
        amenities: { where: { status: "active" }, orderBy: { name: "asc" } },
      },
      orderBy: { name: "asc" },
    });
    return types.map((type) => ({
      ...type,
      rooms: type.rooms.map((room) => ({
        ...room,
        occupancyStatus: room.bookingItems.length ? "occupied" : "vacant",
      })),
    }));
  }

  housekeepingStaff(resortId: string) {
    return this.staffForPermission(resortId, "housekeeping.manage");
  }

  maintenanceStaff(resortId: string) {
    return this.staffForPermission(resortId, "maintenance.manage");
  }

  async housekeepingTasks(resortId: string, statusValue?: string) {
    const status = statusValue
      ? enumValue(statusValue, "Status", HOUSEKEEPING_TASK_STATUSES)
      : undefined;
    return this.prisma.housekeepingTask.findMany({
      where: { resortId, ...(status ? { status } : {}) },
      include: {
        room: { select: { id: true, roomNumber: true, floor: true, housekeepingStatus: true } },
        booking: { select: { id: true, reference: true, checkIn: true, checkOut: true } },
        assignedTo: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [{ status: "asc" }, { scheduledFor: "asc" }, { createdAt: "desc" }],
      take: 250,
    });
  }

  async createHousekeepingTask(resortId: string, actorId: string, body: Record<string, unknown>) {
    const roomId = requiredText(body.roomId, "Room", 36);
    const taskType = enumValue(body.taskType ?? "routine", "Task type", HOUSEKEEPING_TYPES);
    const priority = enumValue(body.priority ?? "normal", "Priority", PRIORITIES);
    const scheduledFor = optionalDate(body.scheduledFor, "Scheduled time");
    const assignedToUserId = optionalText(body.assignedToUserId, "Assigned staff ID", 36);
    const notes = optionalText(body.notes, "Task notes", 2000);
    const bookingId = optionalText(body.bookingId, "Booking ID", 36);
    const room = await this.prisma.room.findFirst({
      where: { id: roomId, resortId, deletedAt: null, archivedAt: null },
      select: { id: true },
    });
    if (!room) throw new NotFoundException("Room not found");
    if (assignedToUserId) {
      await this.assertStaffPermission(resortId, assignedToUserId, "housekeeping.manage");
    }
    if (bookingId) {
      const bookingRoom = await this.prisma.bookingItem.findFirst({
        where: {
          resortId,
          bookingId,
          roomId,
          status: "active",
          booking: { deletedAt: null, status: { notIn: ["cancelled", "no_show"] } },
        },
        select: { id: true },
      });
      if (!bookingRoom) {
        throw new BadRequestException("The selected booking is not assigned to this room");
      }
    }
    const task = await this.prisma.housekeepingTask.create({
      data: {
        resortId,
        roomId,
        bookingId,
        taskType,
        priority,
        status: assignedToUserId ? "assigned" : "pending",
        scheduledFor,
        assignedToUserId,
        notes,
      },
      include: {
        room: { select: { id: true, roomNumber: true, floor: true, housekeepingStatus: true } },
        booking: { select: { id: true, reference: true, checkIn: true, checkOut: true } },
        assignedTo: { select: { id: true, displayName: true, email: true } },
      },
    });
    await this.audit(
      resortId,
      actorId,
      "housekeeping.task.created",
      task.id,
      {},
      {
        roomId,
        taskType,
        priority,
        assignedToUserId,
      },
    );
    return task;
  }

  async updateHousekeepingTask(
    resortId: string,
    taskId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const current = await this.prisma.housekeepingTask.findFirst({
      where: { id: taskId, resortId },
      include: { room: { select: { id: true } } },
    });
    if (!current) throw new NotFoundException("Housekeeping task not found");

    const data: Prisma.HousekeepingTaskUpdateInput = {};
    let nextStatus = current.status;
    if (body.status !== undefined) {
      nextStatus = enumValue(body.status, "Status", HOUSEKEEPING_TASK_STATUSES);
      const allowed: Record<string, string[]> = {
        pending: ["assigned", "in_progress", "cancelled"],
        assigned: ["pending", "in_progress", "cancelled"],
        in_progress: ["assigned", "completed", "cancelled"],
        completed: [],
        cancelled: [],
      };
      if (nextStatus !== current.status && !allowed[current.status]?.includes(nextStatus)) {
        throw new ConflictException(`Cannot move a ${current.status} task to ${nextStatus}`);
      }
      data.status = nextStatus;
      if (nextStatus === "in_progress" && !current.startedAt) data.startedAt = new Date();
      data.completedAt = nextStatus === "completed" ? new Date() : null;
    }
    if (body.priority !== undefined)
      data.priority = enumValue(body.priority, "Priority", PRIORITIES);
    if (body.scheduledFor !== undefined)
      data.scheduledFor = optionalDate(body.scheduledFor, "Scheduled time");
    if (body.notes !== undefined) data.notes = optionalText(body.notes, "Task notes", 2000);
    if (body.assignedToUserId !== undefined) {
      const assignedToUserId = optionalText(body.assignedToUserId, "Assigned staff ID", 36);
      if (assignedToUserId) {
        await this.assertStaffPermission(resortId, assignedToUserId, "housekeeping.manage");
      }
      data.assignedTo = assignedToUserId
        ? { connect: { id: assignedToUserId } }
        : { disconnect: true };
      if (assignedToUserId && current.status === "pending") data.status = "assigned";
    }
    const completionNotes =
      body.completionNotes === undefined
        ? current.completionNotes
        : optionalText(body.completionNotes, "Completion notes", 2000);
    if (body.completionNotes !== undefined) data.completionNotes = completionNotes;
    if (nextStatus === "completed" && !completionNotes) {
      throw new BadRequestException("Completion notes are required to complete the task");
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const task = await tx.housekeepingTask.update({
        where: { id: current.id },
        data,
        include: {
          room: { select: { id: true, roomNumber: true, floor: true, housekeepingStatus: true } },
          booking: { select: { id: true, reference: true, checkIn: true, checkOut: true } },
          assignedTo: { select: { id: true, displayName: true, email: true } },
        },
      });
      if (nextStatus === "in_progress" || nextStatus === "completed") {
        await tx.room.update({
          where: { id: current.roomId },
          data: {
            housekeepingStatus:
              nextStatus === "in_progress"
                ? "cleaning"
                : current.taskType === "checkin_prep"
                  ? "inspected"
                  : "clean",
          },
        });
      }
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "housekeeping.task.updated",
          entityType: "housekeeping_task",
          entityId: current.id,
          beforeData: { status: current.status, priority: current.priority },
          afterData: { status: task.status, priority: task.priority },
        },
      });
      return task;
    });
    return updated;
  }

  async setHousekeepingRoomStatus(
    resortId: string,
    roomId: string,
    actorId: string,
    value: unknown,
  ) {
    const status = enumValue(value, "Room status", HOUSEKEEPING_ROOM_STATUSES);
    const current = await this.prisma.room.findFirst({
      where: { id: roomId, resortId, deletedAt: null, archivedAt: null },
      select: { id: true, housekeepingStatus: true },
    });
    if (!current) throw new NotFoundException("Room not found");
    const room = await this.prisma.room.update({
      where: { id: current.id },
      data: { housekeepingStatus: status },
    });
    await this.audit(
      resortId,
      actorId,
      "room.housekeeping_status.updated",
      roomId,
      {
        status: current.housekeepingStatus,
      },
      { status },
    );
    return room;
  }

  async maintenanceTasks(resortId: string, statusValue?: string) {
    const status = statusValue
      ? enumValue(statusValue, "Status", MAINTENANCE_TASK_STATUSES)
      : undefined;
    return this.prisma.maintenanceTask.findMany({
      where: { resortId, ...(status ? { status } : {}) },
      include: {
        room: { select: { id: true, roomNumber: true, floor: true, status: true } },
        assignedTo: { select: { id: true, displayName: true, email: true } },
        expenses: { orderBy: { createdAt: "desc" } },
      },
      orderBy: [{ status: "asc" }, { priority: "desc" }, { createdAt: "desc" }],
      take: 250,
    });
  }

  async createMaintenanceTask(resortId: string, actorId: string, body: Record<string, unknown>) {
    const roomId = optionalText(body.roomId, "Room ID", 36);
    const title = requiredText(body.title, "Title", 180);
    const description = requiredText(body.description, "Description", 5000);
    const priority = enumValue(body.priority ?? "normal", "Priority", PRIORITIES);
    const assignedToUserId = optionalText(body.assignedToUserId, "Assigned staff ID", 36);
    const scheduledFor = optionalDate(body.scheduledFor, "Scheduled time");
    const blocksRoom = body.blocksRoom === true;
    if (body.blocksRoom !== undefined && typeof body.blocksRoom !== "boolean") {
      throw new BadRequestException("blocksRoom must be true or false");
    }
    if (roomId) {
      const room = await this.prisma.room.findFirst({
        where: { id: roomId, resortId, deletedAt: null, archivedAt: null },
        select: { id: true },
      });
      if (!room) throw new NotFoundException("Room not found");
    }
    if (assignedToUserId) {
      await this.assertStaffPermission(resortId, assignedToUserId, "maintenance.manage");
    }

    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.maintenanceTask.create({
        data: {
          resortId,
          roomId,
          title,
          description,
          priority,
          scheduledFor,
          assignedToUserId,
          status: assignedToUserId ? "assigned" : "open",
          issueKey: issueKey(roomId, title),
          blocksRoom,
        },
        include: {
          room: { select: { id: true, roomNumber: true, floor: true, status: true } },
          assignedTo: { select: { id: true, displayName: true, email: true } },
          expenses: true,
        },
      });
      if (blocksRoom && roomId) {
        await tx.room.updateMany({
          where: { id: roomId, resortId, status: { not: "out_of_order" } },
          data: { status: "maintenance" },
        });
      }
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "maintenance.task.created",
          entityType: "maintenance_task",
          entityId: created.id,
          afterData: { title, roomId, priority, blocksRoom },
        },
      });
      return created;
    });
    return task;
  }

  async updateMaintenanceTask(
    resortId: string,
    taskId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const current = await this.prisma.maintenanceTask.findFirst({
      where: { id: taskId, resortId },
    });
    if (!current) throw new NotFoundException("Maintenance task not found");
    const data: Prisma.MaintenanceTaskUpdateInput = {};
    let nextStatus = current.status;
    if (body.status !== undefined) {
      nextStatus = enumValue(body.status, "Status", MAINTENANCE_TASK_STATUSES);
      const allowed: Record<string, string[]> = {
        open: ["assigned", "in_progress", "cancelled"],
        assigned: ["open", "in_progress", "cancelled"],
        in_progress: ["assigned", "completed", "cancelled"],
        completed: [],
        cancelled: [],
      };
      if (nextStatus !== current.status && !allowed[current.status]?.includes(nextStatus)) {
        throw new ConflictException(`Cannot move a ${current.status} task to ${nextStatus}`);
      }
      data.status = nextStatus;
      if (nextStatus === "in_progress" && !current.startedAt) data.startedAt = new Date();
      data.completedAt = nextStatus === "completed" ? new Date() : null;
    }
    if (body.priority !== undefined)
      data.priority = enumValue(body.priority, "Priority", PRIORITIES);
    if (body.scheduledFor !== undefined)
      data.scheduledFor = optionalDate(body.scheduledFor, "Scheduled time");
    if (body.title !== undefined) {
      const title = requiredText(body.title, "Title", 180);
      data.title = title;
      data.issueKey = issueKey(current.roomId, title);
    }
    if (body.description !== undefined)
      data.description = requiredText(body.description, "Description", 5000);
    if (body.blocksRoom !== undefined) {
      if (typeof body.blocksRoom !== "boolean") {
        throw new BadRequestException("blocksRoom must be true or false");
      }
      data.blocksRoom = body.blocksRoom;
    }
    if (body.completionNotes !== undefined)
      data.completionNotes = optionalText(body.completionNotes, "Completion notes", 3000);
    if (body.assignedToUserId !== undefined) {
      const assignedToUserId = optionalText(body.assignedToUserId, "Assigned staff ID", 36);
      if (assignedToUserId) {
        await this.assertStaffPermission(resortId, assignedToUserId, "maintenance.manage");
      }
      data.assignedTo = assignedToUserId
        ? { connect: { id: assignedToUserId } }
        : { disconnect: true };
      if (assignedToUserId && current.status === "open") data.status = "assigned";
    }
    const notes =
      body.completionNotes === undefined
        ? current.completionNotes
        : optionalText(body.completionNotes, "Completion notes", 3000);
    if (nextStatus === "completed" && !notes) {
      throw new BadRequestException("Completed work notes are required to complete the task");
    }

    return this.prisma.$transaction(async (tx) => {
      const task = await tx.maintenanceTask.update({
        where: { id: current.id },
        data,
        include: {
          room: { select: { id: true, roomNumber: true, floor: true, status: true } },
          assignedTo: { select: { id: true, displayName: true, email: true } },
          expenses: { orderBy: { createdAt: "desc" } },
        },
      });
      if (body.blocksRoom === true && current.roomId) {
        await tx.room.updateMany({
          where: { id: current.roomId, resortId, status: { not: "out_of_order" } },
          data: { status: "maintenance" },
        });
      }
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "maintenance.task.updated",
          entityType: "maintenance_task",
          entityId: current.id,
          beforeData: { status: current.status, priority: current.priority },
          afterData: { status: task.status, priority: task.priority },
        },
      });
      return task;
    });
  }

  async updateOperationalRoomStatus(
    resortId: string,
    roomId: string,
    actorId: string,
    value: unknown,
  ) {
    const status = enumValue(value, "Room availability status", OPERATIONAL_ROOM_STATUSES);
    const current = await this.prisma.room.findFirst({
      where: { id: roomId, resortId, deletedAt: null, archivedAt: null },
      select: { id: true, status: true },
    });
    if (!current) throw new NotFoundException("Room not found");
    const room = await this.prisma.room.update({
      where: { id: roomId },
      data: { status },
    });
    await this.audit(
      resortId,
      actorId,
      "room.operational_status.updated",
      roomId,
      {
        status: current.status,
      },
      { status },
    );
    return room;
  }

  async createMaintenanceExpense(
    resortId: string,
    taskId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const task = await this.prisma.maintenanceTask.findFirst({
      where: { id: taskId, resortId },
      select: { id: true },
    });
    if (!task) throw new NotFoundException("Maintenance task not found");
    const amountValue = Number(body.amount);
    if (!Number.isFinite(amountValue) || amountValue <= 0) {
      throw new BadRequestException("Expense amount must be greater than zero");
    }
    const amount = new Prisma.Decimal(amountValue);
    const description = requiredText(body.description, "Expense description", 500);
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId },
      select: { currency: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    const expense = await this.prisma.maintenanceExpense.create({
      data: {
        resortId,
        maintenanceTaskId: task.id,
        recordedByUserId: actorId,
        amount,
        currency: resort.currency,
        description,
      },
    });
    await this.audit(
      resortId,
      actorId,
      "maintenance.expense.created",
      expense.id,
      {},
      {
        maintenanceTaskId: task.id,
        amount,
        currency: resort.currency,
      },
    );
    return expense;
  }

  async uploadMaintenancePhoto(
    resortId: string,
    taskId: string,
    actorId: string,
    file: Express.Multer.File,
  ) {
    if (!file || file.size === 0 || file.size > MAX_PHOTO_BYTES) {
      throw new BadRequestException("Choose a maintenance photo up to 10 MB");
    }
    const extension = PHOTO_TYPES.get(file.mimetype);
    if (!extension) throw new BadRequestException("Maintenance photos must be JPEG, PNG or WebP");
    const task = await this.prisma.maintenanceTask.findFirst({
      where: { id: taskId, resortId },
      select: { id: true, photos: true },
    });
    if (!task) throw new NotFoundException("Maintenance task not found");
    if (Array.isArray(task.photos) && task.photos.length >= 20) {
      throw new BadRequestException("A maintenance task can have at most 20 photos");
    }
    const { endpoint, bucket, accessKeyId, secretAccessKey, publicBaseUrl } = this.storageConfig();
    const key = `${resortId}/maintenance/${task.id}/${randomUUID()}${extension}`;
    const client = new S3Client({
      endpoint,
      region: process.env.S3_REGION || "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: file.buffer,
          ContentLength: file.size,
          ContentType: file.mimetype,
        }),
      );
    } finally {
      client.destroy();
    }
    const photo = {
      url: `${publicBaseUrl.replace(/\/+$/, "")}/${key}`,
      name: file.originalname.slice(0, 180),
      uploadedAt: new Date().toISOString(),
    };
    const photos = Array.isArray(task.photos) ? task.photos : [];
    const updated = await this.prisma.maintenanceTask.update({
      where: { id: task.id },
      data: { photos: [...photos, photo] as Prisma.InputJsonArray },
      select: { id: true, photos: true },
    });
    await this.audit(
      resortId,
      actorId,
      "maintenance.photo.uploaded",
      task.id,
      {},
      {
        photoUrl: photo.url,
      },
    );
    return updated;
  }

  async recurringMaintenanceIssues(resortId: string) {
    const tasks = await this.prisma.maintenanceTask.findMany({
      where: { resortId, issueKey: { not: null } },
      select: {
        id: true,
        issueKey: true,
        title: true,
        status: true,
        createdAt: true,
        room: { select: { id: true, roomNumber: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    const grouped = new Map<
      string,
      {
        issueKey: string;
        title: string;
        room: { id: string; roomNumber: string } | null;
        tasks: typeof tasks;
      }
    >();
    for (const task of tasks) {
      if (!task.issueKey) continue;
      const group = grouped.get(task.issueKey) ?? {
        issueKey: task.issueKey,
        title: task.title,
        room: task.room,
        tasks: [],
      };
      group.tasks.push(task);
      grouped.set(task.issueKey, group);
    }
    return [...grouped.values()]
      .filter((group) => group.tasks.length > 1)
      .map(({ issueKey: key, ...group }) => ({
        issueKey: key,
        ...group,
        occurrenceCount: group.tasks.length,
      }));
  }

  private async staffForPermission(resortId: string, permission: string) {
    const assignments = await this.prisma.userRole.findMany({
      where: {
        resortId,
        status: "active",
        role: {
          status: "active",
          permissions: { some: { permission: { code: permission, status: "active" } } },
        },
        user: {
          status: "active",
          deletedAt: null,
          staff: { some: { resortId, status: "active", deletedAt: null } },
        },
      },
      select: { user: { select: { id: true, displayName: true, email: true } } },
      orderBy: { user: { displayName: "asc" } },
    });
    return [...new Map(assignments.map(({ user }) => [user.id, user])).values()];
  }

  private async assertStaffPermission(resortId: string, userId: string, permission: string) {
    const assignment = await this.prisma.userRole.findFirst({
      where: {
        resortId,
        userId,
        status: "active",
        role: {
          status: "active",
          permissions: { some: { permission: { code: permission, status: "active" } } },
        },
        user: {
          status: "active",
          deletedAt: null,
          staff: { some: { resortId, status: "active", deletedAt: null } },
        },
      },
      select: { userId: true },
    });
    if (!assignment) {
      throw new BadRequestException("Assigned staff must be active in this resort and department");
    }
  }

  private async audit(
    resortId: string,
    actorId: string,
    action: string,
    entityId: string,
    beforeData: Prisma.InputJsonValue,
    afterData: Prisma.InputJsonValue,
  ) {
    return this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action,
        entityType: action.split(".")[0],
        entityId,
        beforeData,
        afterData,
      },
    });
  }

  private storageConfig() {
    const endpoint = process.env.S3_ENDPOINT;
    const bucket = process.env.S3_BUCKET;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
    const publicBaseUrl = process.env.S3_PUBLIC_BASE_URL;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || !publicBaseUrl) {
      throw new ServiceUnavailableException("S3-compatible media storage is not configured");
    }
    return { endpoint, bucket, accessKeyId, secretAccessKey, publicBaseUrl };
  }
}
