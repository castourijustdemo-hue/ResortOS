import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";

const SETTLED_PAYMENT_STATUSES = ["paid", "succeeded", "captured", "completed"];
const OCCUPYING_BOOKING_STATUSES = ["confirmed", "checked_in", "in_house"];
const ROOM_STATUSES = ["available", "maintenance", "out_of_order"];
const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "no_show",
];

function requiredText(value: unknown, label: string, maxLength = 180): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new BadRequestException(`${label} is required and must be under ${maxLength} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maxLength = 500): string | undefined {
  if (value === undefined) return undefined;
  if (value !== null && (typeof value !== "string" || value.length > maxLength)) {
    throw new BadRequestException(`${label} must be a string under ${maxLength} characters`);
  }
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function positiveNumber(value: unknown, label: string, allowZero = false): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) {
    throw new BadRequestException(
      `${label} must be ${allowZero ? "non-negative" : "greater than zero"}`,
    );
  }
  return parsed;
}

function utcDate(value: unknown, label: string): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(`${label} must be a date in YYYY-MM-DD format`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${label} is not a valid date`);
  }
  return date;
}

function localDate(timezone: string, date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(date: Date, count: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + count);
  return next;
}

function decimalNumber(value: Prisma.Decimal | number): number {
  return Number(value);
}

function nonNegativeAmount(value: unknown, label: string): Prisma.Decimal {
  return new Prisma.Decimal(positiveNumber(value, label, true));
}

function jsonObjectInput(value: unknown, label: string): Prisma.InputJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException(`${label} must be an object`);
  }
  return value as Prisma.InputJsonObject;
}

function childPriceRules(value: unknown): Prisma.InputJsonArray {
  if (!Array.isArray(value)) throw new BadRequestException("Child pricing must be a list");
  return value.map((rule, index) => {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
      throw new BadRequestException(`Child pricing rule ${index + 1} is invalid`);
    }
    const item = rule as Record<string, unknown>;
    const maxAge = Math.floor(positiveNumber(item.maxAge, `Child age limit ${index + 1}`, true));
    const amount = positiveNumber(item.amount, `Child amount ${index + 1}`, true);
    if (maxAge > 17) throw new BadRequestException("Child age limits cannot exceed 17");
    return { maxAge, amount };
  });
}

@Injectable()
export class OperationsService {
  constructor(private readonly prisma: PrismaService) {}

  async dashboard(resortId: string, includeFinance: boolean, includeBookings: boolean) {
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { name: true, timezone: true, currency: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");

    const todayText = localDate(resort.timezone);
    const today = utcDate(todayText, "today");
    const monthStartText = `${todayText.slice(0, 7)}-01`;
    const monthStart = utcDate(monthStartText, "month start");
    const nextMonth = new Date(
      Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1),
    );
    const monthDays = Math.round((nextMonth.getTime() - monthStart.getTime()) / 86_400_000);
    const weekEnd = addDays(today, 7);
    const activeBookingWhere = {
      resortId,
      deletedAt: null,
      status: { notIn: ["cancelled", "no_show"] },
    };

    const [
      reservationCount,
      arrivals,
      departures,
      roomCount,
      occupiedItems,
      monthPayments,
      monthRefunds,
      unpaidBookings,
      monthItems,
      sources,
      recentBookings,
      upcomingArrivals,
      upcomingDepartures,
    ] = await Promise.all([
      this.prisma.booking.count({ where: activeBookingWhere }),
      this.prisma.booking.count({
        where: {
          ...activeBookingWhere,
          checkIn: today,
          status: { notIn: ["cancelled", "no_show"] },
        },
      }),
      this.prisma.booking.count({
        where: {
          ...activeBookingWhere,
          checkOut: today,
          status: { notIn: ["cancelled", "no_show"] },
        },
      }),
      this.prisma.room.count({
        where: {
          resortId,
          deletedAt: null,
          archivedAt: null,
          status: { notIn: ["out_of_order", "maintenance", "inactive"] },
        },
      }),
      this.prisma.bookingItem.findMany({
        where: {
          resortId,
          status: "active",
          checkIn: { lte: today },
          checkOut: { gt: today },
          booking: { ...activeBookingWhere, status: { in: OCCUPYING_BOOKING_STATUSES } },
        },
        select: { quantity: true },
      }),
      includeFinance
        ? this.prisma.payment.findMany({
            where: {
              resortId,
              status: { in: SETTLED_PAYMENT_STATUSES },
              createdAt: { gte: monthStart, lt: nextMonth },
            },
            select: { amount: true },
          })
        : Promise.resolve([]),
      includeFinance
        ? this.prisma.refund.aggregate({
            where: {
              resortId,
              status: { in: ["succeeded", "completed"] },
              createdAt: { gte: monthStart, lt: nextMonth },
            },
            _sum: { amount: true },
          })
        : Promise.resolve({ _sum: { amount: null } }),
      includeFinance
        ? this.prisma.booking.findMany({
            where: {
              ...activeBookingWhere,
              paymentStatus: { in: ["pending", "partial", "failed", "partially_refunded"] },
            },
            select: {
              total: true,
              payments: {
                select: {
                  amount: true,
                  status: true,
                  refunds: { select: { amount: true, status: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      this.prisma.bookingItem.findMany({
        where: {
          resortId,
          status: "active",
          checkIn: { lt: nextMonth },
          checkOut: { gt: monthStart },
          booking: { ...activeBookingWhere, status: { in: OCCUPYING_BOOKING_STATUSES } },
        },
        select: { checkIn: true, checkOut: true, quantity: true, subtotal: true },
      }),
      this.prisma.booking.groupBy({
        by: ["source"],
        where: { ...activeBookingWhere },
        _count: { _all: true },
      }),
      includeBookings
        ? this.prisma.booking.findMany({
            where: { resortId, deletedAt: null },
            include: { guest: true, items: { include: { roomType: true, room: true } } },
            orderBy: { createdAt: "desc" },
            take: 8,
          })
        : Promise.resolve([]),
      includeBookings
        ? this.prisma.booking.findMany({
            where: {
              ...activeBookingWhere,
              checkIn: { gte: today, lt: weekEnd },
              status: { in: ["pending", "confirmed"] },
            },
            include: { guest: true, items: { include: { roomType: true, room: true } } },
            orderBy: { checkIn: "asc" },
            take: 8,
          })
        : Promise.resolve([]),
      includeBookings
        ? this.prisma.booking.findMany({
            where: {
              ...activeBookingWhere,
              checkOut: { gte: today, lt: weekEnd },
              status: { in: ["confirmed", "checked_in", "in_house"] },
            },
            include: { guest: true, items: { include: { roomType: true, room: true } } },
            orderBy: { checkOut: "asc" },
            take: 8,
          })
        : Promise.resolve([]),
    ]);

    const grossRevenue = monthPayments.reduce(
      (total, payment) => total + decimalNumber(payment.amount),
      0,
    );
    const monthlyRevenue = Math.max(0, grossRevenue - decimalNumber(monthRefunds._sum.amount ?? 0));
    const outstanding = unpaidBookings.reduce((total, booking) => {
      const collected = booking.payments
        .filter((payment) => SETTLED_PAYMENT_STATUSES.includes(payment.status))
        .reduce((sum, payment) => {
          const refunded = payment.refunds
            .filter((refund) => ["succeeded", "completed"].includes(refund.status))
            .reduce((refundSum, refund) => refundSum + decimalNumber(refund.amount), 0);
          return sum + Math.max(0, decimalNumber(payment.amount) - refunded);
        }, 0);
      return total + Math.max(0, decimalNumber(booking.total) - collected);
    }, 0);
    const roomMetrics = monthItems.reduce(
      (total, item) => {
        const start = Math.max(item.checkIn.getTime(), monthStart.getTime());
        const end = Math.min(item.checkOut.getTime(), nextMonth.getTime());
        const nights = Math.max(0, Math.round((end - start) / 86_400_000));
        const totalNights = Math.max(
          1,
          Math.round((item.checkOut.getTime() - item.checkIn.getTime()) / 86_400_000),
        );
        return {
          soldRoomNights: total.soldRoomNights + nights * item.quantity,
          roomRevenue: total.roomRevenue + (decimalNumber(item.subtotal) * nights) / totalNights,
        };
      },
      { soldRoomNights: 0, roomRevenue: 0 },
    );
    const occupiedToday = occupiedItems.reduce((total, item) => total + item.quantity, 0);
    const availableRoomNights = roomCount * monthDays;

    return {
      resort: { name: resort.name, timezone: resort.timezone, currency: resort.currency },
      asOf: todayText,
      metrics: {
        totalReservations: reservationCount,
        arrivalsToday: arrivals,
        departuresToday: departures,
        occupancy: roomCount ? Math.min(100, (occupiedToday / roomCount) * 100) : 0,
        monthlyRevenue: includeFinance ? monthlyRevenue : null,
        outstandingPayments: includeFinance ? outstanding : null,
        averageDailyRate:
          includeFinance && roomMetrics.soldRoomNights
            ? roomMetrics.roomRevenue / roomMetrics.soldRoomNights
            : null,
        revenuePerAvailableRoom:
          includeFinance && availableRoomNights
            ? roomMetrics.roomRevenue / availableRoomNights
            : null,
      },
      bookingSources: sources.map((row) => ({ source: row.source, count: row._count._all })),
      recentBookings,
      upcomingArrivals,
      upcomingDepartures,
    };
  }

  async bookings(resortId: string, filters: Record<string, unknown>) {
    const where: Prisma.BookingWhereInput = { resortId, deletedAt: null };
    const query = optionalText(filters.q, "Search", 120);
    const status = optionalText(filters.status, "Status", 40);
    if (status) where.status = status;
    if (query) {
      where.OR = [
        { reference: { contains: query, mode: "insensitive" } },
        { guest: { firstName: { contains: query, mode: "insensitive" } } },
        { guest: { lastName: { contains: query, mode: "insensitive" } } },
        { guest: { email: { contains: query, mode: "insensitive" } } },
      ];
    }
    if (filters.from || filters.to) {
      where.checkIn = {
        ...(filters.from ? { gte: utcDate(filters.from, "from") } : {}),
        ...(filters.to ? { lte: utcDate(filters.to, "to") } : {}),
      };
    }
    return this.prisma.booking.findMany({
      where,
      include: { guest: true, items: { include: { roomType: true, room: true } } },
      orderBy: [{ checkIn: "asc" }, { createdAt: "desc" }],
      take: 100,
    });
  }

  async booking(resortId: string, bookingId: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, resortId, deletedAt: null },
      include: {
        guest: true,
        items: { include: { roomType: true, room: true } },
        bookingGuests: true,
        payments: { include: { refunds: true }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!booking) throw new NotFoundException("Reservation not found");
    return booking;
  }

  async updateBookingStatus(
    resortId: string,
    bookingId: string,
    actorId: string,
    statusValue: unknown,
  ) {
    const status = requiredText(statusValue, "Status", 40);
    if (!BOOKING_STATUSES.includes(status))
      throw new BadRequestException("Unsupported reservation status");
    const before = await this.booking(resortId, bookingId);
    const after = await this.prisma.booking.update({
      where: { id: before.id },
      data: { status },
    });
    await this.audit(
      resortId,
      actorId,
      "booking.status.updated",
      "booking",
      bookingId,
      {
        status: before.status,
      },
      { status },
    );
    return after;
  }

  async guestRequests(resortId: string, statusValue?: string) {
    const status = statusValue ? requiredText(statusValue, "Status", 40) : undefined;
    return this.prisma.serviceRequest.findMany({
      where: { resortId, ...(status ? { status } : {}) },
      orderBy: [{ status: "asc" }, { requestedAt: "desc" }],
      take: 200,
      select: {
        id: true,
        requestType: true,
        status: true,
        details: true,
        requestedAt: true,
        updatedAt: true,
        guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        booking: { select: { id: true, reference: true, checkIn: true, checkOut: true } },
        service: { select: { name: true } },
      },
    });
  }

  async updateGuestRequestStatus(
    resortId: string,
    requestId: string,
    actorId: string,
    statusValue: unknown,
  ) {
    const status = requiredText(statusValue, "Status", 40);
    if (!["requested", "acknowledged", "in_progress", "completed", "declined"].includes(status)) {
      throw new BadRequestException("Unsupported guest request status");
    }
    const request = await this.prisma.serviceRequest.findFirst({
      where: { id: requestId, resortId },
      select: { id: true, status: true, requestType: true },
    });
    if (!request) throw new NotFoundException("Guest request not found");
    const updated = await this.prisma.serviceRequest.update({
      where: { id: request.id },
      data: {
        status,
        completedAt: status === "completed" ? new Date() : null,
      },
      select: { id: true, requestType: true, status: true, updatedAt: true },
    });
    await this.audit(
      resortId,
      actorId,
      "guest_portal.request.status_updated",
      "service_request",
      request.id,
      { status: request.status, requestType: request.requestType },
      { status },
    );
    return updated;
  }

  async rooms(resortId: string) {
    return this.prisma.roomType.findMany({
      where: { resortId, deletedAt: null, archivedAt: null },
      include: {
        rooms: { where: { deletedAt: null, archivedAt: null }, orderBy: { roomNumber: "asc" } },
        amenities: { where: { status: "active" }, orderBy: { name: "asc" } },
      },
      orderBy: { name: "asc" },
    });
  }

  async createRoomType(resortId: string, body: Record<string, unknown>) {
    const name = requiredText(body.name, "Name");
    const code = requiredText(body.code, "Code", 40).toUpperCase();
    const baseOccupancy = Math.floor(positiveNumber(body.baseOccupancy ?? 2, "Base occupancy"));
    const maxOccupancy = Math.floor(positiveNumber(body.maxOccupancy ?? 2, "Maximum occupancy"));
    if (baseOccupancy > maxOccupancy)
      throw new BadRequestException("Base occupancy cannot exceed maximum occupancy");
    return this.prisma.roomType.create({
      data: {
        resortId,
        name,
        code,
        baseOccupancy,
        maxOccupancy,
        description: optionalText(body.description, "Description", 2000),
        imageUrl: optionalText(body.imageUrl, "Room image URL", 2000),
        bedConfiguration: optionalText(body.bedConfiguration, "Bed configuration", 120),
      },
    });
  }

  async updateRoomType(resortId: string, id: string, body: Record<string, unknown>) {
    const current = await this.prisma.roomType.findFirst({
      where: { id, resortId, deletedAt: null },
    });
    if (!current) throw new NotFoundException("Room category not found");
    const data: Prisma.RoomTypeUpdateInput = {};
    if (body.name !== undefined) data.name = requiredText(body.name, "Name");
    if (body.code !== undefined) data.code = requiredText(body.code, "Code", 40).toUpperCase();
    if (body.baseOccupancy !== undefined)
      data.baseOccupancy = Math.floor(positiveNumber(body.baseOccupancy, "Base occupancy"));
    if (body.maxOccupancy !== undefined)
      data.maxOccupancy = Math.floor(positiveNumber(body.maxOccupancy, "Maximum occupancy"));
    if (body.description !== undefined)
      data.description = optionalText(body.description, "Description", 2000) ?? null;
    if (body.imageUrl !== undefined)
      data.imageUrl = optionalText(body.imageUrl, "Room image URL", 2000) ?? null;
    if (body.bedConfiguration !== undefined)
      data.bedConfiguration = optionalText(body.bedConfiguration, "Bed configuration", 120) ?? null;
    const base = (data.baseOccupancy as number | undefined) ?? current.baseOccupancy;
    const max = (data.maxOccupancy as number | undefined) ?? current.maxOccupancy;
    if (base > max) throw new BadRequestException("Base occupancy cannot exceed maximum occupancy");
    return this.prisma.roomType.update({ where: { id }, data });
  }

  async archiveRoomType(resortId: string, id: string) {
    const result = await this.prisma.roomType.updateMany({
      where: { id, resortId, deletedAt: null },
      data: { status: "archived", archivedAt: new Date(), deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException("Room category not found");
  }

  async createRoom(resortId: string, body: Record<string, unknown>) {
    const roomTypeId = requiredText(body.roomTypeId, "Room category");
    const type = await this.prisma.roomType.findFirst({
      where: { id: roomTypeId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!type) throw new NotFoundException("Room category not found");
    const status = requiredText(body.status ?? "available", "Status", 40);
    if (!ROOM_STATUSES.includes(status)) throw new BadRequestException("Unsupported room status");
    return this.prisma.room.create({
      data: {
        resortId,
        roomTypeId,
        roomNumber: requiredText(body.roomNumber, "Room number", 40),
        floor: optionalText(body.floor, "Floor", 40),
        status,
      },
    });
  }

  async updateRoomStatus(resortId: string, roomId: string, actorId: string, value: unknown) {
    const status = requiredText(value, "Status", 40);
    if (!ROOM_STATUSES.includes(status)) throw new BadRequestException("Unsupported room status");
    const current = await this.prisma.room.findFirst({
      where: { id: roomId, resortId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!current) throw new NotFoundException("Room not found");
    const room = await this.prisma.room.update({ where: { id: current.id }, data: { status } });
    await this.audit(
      resortId,
      actorId,
      "room.status.updated",
      "room",
      roomId,
      { status: current.status },
      { status },
    );
    return room;
  }

  async updateRoom(resortId: string, roomId: string, body: Record<string, unknown>) {
    const current = await this.prisma.room.findFirst({
      where: { id: roomId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!current) throw new NotFoundException("Room not found");
    const data: Prisma.RoomUpdateInput = {};
    if (body.roomNumber !== undefined)
      data.roomNumber = requiredText(body.roomNumber, "Room number", 40);
    if (body.floor !== undefined) data.floor = optionalText(body.floor, "Floor", 40) ?? null;
    if (body.roomTypeId !== undefined) {
      const roomTypeId = requiredText(body.roomTypeId, "Room category");
      const type = await this.prisma.roomType.findFirst({
        where: { id: roomTypeId, resortId, deletedAt: null },
        select: { id: true },
      });
      if (!type) throw new NotFoundException("Room category not found");
      data.roomType = { connect: { id: roomTypeId } };
    }
    return this.prisma.room.update({ where: { id: current.id }, data });
  }

  async archiveRoom(resortId: string, id: string) {
    const result = await this.prisma.room.updateMany({
      where: { id, resortId, deletedAt: null },
      data: { status: "inactive", archivedAt: new Date(), deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException("Room not found");
  }

  async addAmenity(resortId: string, roomTypeId: string, body: Record<string, unknown>) {
    const type = await this.prisma.roomType.findFirst({
      where: { id: roomTypeId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!type) throw new NotFoundException("Room category not found");
    const name = requiredText(body.name, "Amenity name", 120);
    const code = requiredText(
      body.code ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      "Amenity code",
      80,
    );
    return this.prisma.roomAmenity.create({ data: { resortId, roomTypeId, name, code } });
  }

  async deleteAmenity(resortId: string, id: string) {
    const result = await this.prisma.roomAmenity.deleteMany({ where: { id, resortId } });
    if (!result.count) throw new NotFoundException("Amenity not found");
  }

  async ratePlans(resortId: string) {
    return this.prisma.ratePlan.findMany({
      where: { resortId, deletedAt: null, archivedAt: null },
      include: { roomType: true, seasonalRates: { orderBy: { startDate: "asc" } } },
      orderBy: [{ roomType: { name: "asc" } }, { name: "asc" }],
    });
  }

  async createRatePlan(resortId: string, body: Record<string, unknown>) {
    const roomTypeId = requiredText(body.roomTypeId, "Room category");
    const roomType = await this.prisma.roomType.findFirst({
      where: { id: roomTypeId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!roomType) throw new NotFoundException("Room category not found");
    const currency = requiredText(body.currency, "Currency", 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency))
      throw new BadRequestException("Currency must be a three-letter code");
    return this.prisma.ratePlan.create({
      data: {
        resortId,
        roomTypeId,
        name: requiredText(body.name, "Rate plan name"),
        code: requiredText(body.code, "Rate plan code", 40).toUpperCase(),
        currency,
        baseAmount: new Prisma.Decimal(positiveNumber(body.baseAmount, "Base amount")),
        ...(body.weekdayAmount !== undefined
          ? { weekdayAmount: nonNegativeAmount(body.weekdayAmount, "Weekday rate") }
          : {}),
        ...(body.weekendAmount !== undefined
          ? { weekendAmount: nonNegativeAmount(body.weekendAmount, "Weekend rate") }
          : {}),
        ...(body.extraAdultAmount !== undefined
          ? { extraAdultAmount: nonNegativeAmount(body.extraAdultAmount, "Extra adult charge") }
          : {}),
        ...(body.childAmount !== undefined
          ? { childAmount: nonNegativeAmount(body.childAmount, "Child charge") }
          : {}),
        ...(body.extraBedAmount !== undefined
          ? { extraBedAmount: nonNegativeAmount(body.extraBedAmount, "Extra bed charge") }
          : {}),
        ...(body.mealPlan !== undefined
          ? { mealPlan: requiredText(body.mealPlan, "Meal plan", 80) }
          : {}),
        ...(body.childPricing !== undefined
          ? { childPricing: childPriceRules(body.childPricing) }
          : {}),
        ...(body.cancellationPolicy !== undefined
          ? {
              cancellationPolicy: optionalText(
                body.cancellationPolicy,
                "Cancellation policy",
                2000,
              ),
            }
          : {}),
        ...(body.packageDetails !== undefined
          ? { packageDetails: jsonObjectInput(body.packageDetails, "Package details") }
          : {}),
      },
    });
  }

  async updateRatePlan(resortId: string, id: string, body: Record<string, unknown>) {
    const current = await this.prisma.ratePlan.findFirst({
      where: { id, resortId, deletedAt: null },
    });
    if (!current) throw new NotFoundException("Rate plan not found");
    const data: Prisma.RatePlanUpdateInput = {};
    if (body.name !== undefined) data.name = requiredText(body.name, "Rate plan name");
    if (body.code !== undefined)
      data.code = requiredText(body.code, "Rate plan code", 40).toUpperCase();
    if (body.baseAmount !== undefined)
      data.baseAmount = new Prisma.Decimal(positiveNumber(body.baseAmount, "Base amount"));
    if (body.weekdayAmount !== undefined)
      data.weekdayAmount =
        body.weekdayAmount === null ? null : nonNegativeAmount(body.weekdayAmount, "Weekday rate");
    if (body.weekendAmount !== undefined)
      data.weekendAmount =
        body.weekendAmount === null ? null : nonNegativeAmount(body.weekendAmount, "Weekend rate");
    if (body.extraAdultAmount !== undefined)
      data.extraAdultAmount = nonNegativeAmount(body.extraAdultAmount, "Extra adult charge");
    if (body.childAmount !== undefined)
      data.childAmount = nonNegativeAmount(body.childAmount, "Child charge");
    if (body.extraBedAmount !== undefined)
      data.extraBedAmount = nonNegativeAmount(body.extraBedAmount, "Extra bed charge");
    if (body.mealPlan !== undefined) data.mealPlan = requiredText(body.mealPlan, "Meal plan", 80);
    if (body.childPricing !== undefined) data.childPricing = childPriceRules(body.childPricing);
    if (body.cancellationPolicy !== undefined)
      data.cancellationPolicy =
        optionalText(body.cancellationPolicy, "Cancellation policy", 2000) ?? null;
    if (body.packageDetails !== undefined)
      data.packageDetails = jsonObjectInput(body.packageDetails, "Package details");
    if (body.status !== undefined) {
      const status = requiredText(body.status, "Status", 40);
      if (!["active", "inactive"].includes(status))
        throw new BadRequestException("Unsupported rate plan status");
      data.status = status;
    }
    return this.prisma.ratePlan.update({ where: { id }, data });
  }

  async archiveRatePlan(resortId: string, id: string) {
    const result = await this.prisma.ratePlan.updateMany({
      where: { id, resortId, deletedAt: null },
      data: { status: "inactive", archivedAt: new Date(), deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException("Rate plan not found");
  }

  async createSeasonalRate(resortId: string, body: Record<string, unknown>) {
    const ratePlanId = requiredText(body.ratePlanId, "Rate plan");
    const ratePlan = await this.prisma.ratePlan.findFirst({
      where: { id: ratePlanId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!ratePlan) throw new NotFoundException("Rate plan not found");
    const startDate = utcDate(body.startDate, "Start date");
    const endDate = utcDate(body.endDate, "End date");
    if (endDate <= startDate) throw new BadRequestException("End date must be after start date");
    return this.prisma.seasonalRate.create({
      data: {
        resortId,
        ratePlanId,
        startDate,
        endDate,
        amount: new Prisma.Decimal(positiveNumber(body.amount, "Seasonal amount")),
      },
    });
  }

  async updateSeasonalRate(resortId: string, id: string, body: Record<string, unknown>) {
    const current = await this.prisma.seasonalRate.findFirst({
      where: { id, resortId },
      select: { id: true, startDate: true, endDate: true },
    });
    if (!current) throw new NotFoundException("Seasonal rate not found");
    const startDate =
      body.startDate === undefined ? current.startDate : utcDate(body.startDate, "Start date");
    const endDate =
      body.endDate === undefined ? current.endDate : utcDate(body.endDate, "End date");
    if (endDate <= startDate) throw new BadRequestException("End date must be after start date");
    const data: Prisma.SeasonalRateUpdateInput = { startDate, endDate };
    if (body.amount !== undefined)
      data.amount = new Prisma.Decimal(positiveNumber(body.amount, "Seasonal amount"));
    if (body.status !== undefined) {
      const status = requiredText(body.status, "Status", 40);
      if (!["active", "inactive"].includes(status))
        throw new BadRequestException("Unsupported seasonal rate status");
      data.status = status;
    }
    return this.prisma.seasonalRate.update({ where: { id }, data });
  }

  async deleteSeasonalRate(resortId: string, id: string) {
    const result = await this.prisma.seasonalRate.updateMany({
      where: { id, resortId },
      data: { status: "inactive" },
    });
    if (!result.count) throw new NotFoundException("Seasonal rate not found");
  }

  async inventory(resortId: string, fromValue: unknown, toValue: unknown) {
    const from = utcDate(fromValue, "Start date");
    const to = utcDate(toValue, "End date");
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
    if (days < 0 || days > 60)
      throw new BadRequestException("Inventory range must be 1 to 61 days");
    return this.prisma.roomInventory.findMany({
      where: { resortId, date: { gte: from, lte: to } },
      include: { roomType: { select: { id: true, name: true, code: true } } },
      orderBy: [{ date: "asc" }, { roomType: { name: "asc" } }],
    });
  }

  async upsertInventory(resortId: string, body: Record<string, unknown>) {
    const roomTypeId = requiredText(body.roomTypeId, "Room category");
    const date = utcDate(body.date, "Date");
    const totalCount = Math.floor(positiveNumber(body.totalCount, "Total rooms", true));
    const availableCount = Math.floor(positiveNumber(body.availableCount, "Available rooms", true));
    const status = requiredText(body.status ?? "open", "Inventory status", 20);
    if (!["open", "closed"].includes(status)) {
      throw new BadRequestException("Inventory status must be open or closed");
    }
    return this.prisma.$transaction(async (tx) => {
      const roomType = await tx.roomType.findFirst({
        where: { id: roomTypeId, resortId, deletedAt: null },
        select: {
          id: true,
          _count: {
            select: {
              rooms: {
                where: {
                  deletedAt: null,
                  archivedAt: null,
                  status: { notIn: ["inactive", "maintenance", "out_of_order"] },
                },
              },
            },
          },
        },
      });
      if (!roomType) throw new NotFoundException("Room category not found");
      if (totalCount > roomType._count.rooms) {
        throw new BadRequestException(
          "Total inventory cannot exceed the active physical room count",
        );
      }
      await tx.roomInventory.upsert({
        where: { resortId_roomTypeId_date: { resortId, roomTypeId, date } },
        create: {
          resortId,
          roomTypeId,
          date,
          totalCount,
          availableCount: totalCount,
          soldCount: 0,
          blockedCount: 0,
        },
        update: {},
      });
      await tx.$queryRaw`
        SELECT "id" FROM "room_inventory"
        WHERE "resort_id" = ${resortId}::uuid
          AND "room_type_id" = ${roomTypeId}::uuid
          AND "date" = ${date}::date
        FOR UPDATE
      `;
      const sold = await tx.bookingItem.aggregate({
        where: {
          resortId,
          roomTypeId,
          status: "active",
          checkIn: { lte: date },
          checkOut: { gt: date },
          booking: { resortId, deletedAt: null, status: { notIn: ["cancelled", "no_show"] } },
        },
        _sum: { quantity: true },
      });
      const holds = await tx.inventoryHoldDay.aggregate({
        where: {
          resortId,
          roomTypeId,
          date,
          hold: { status: "active", expiresAt: { gt: new Date() } },
        },
        _sum: { quantity: true },
      });
      const soldCount = sold._sum.quantity ?? 0;
      const heldCount = holds._sum.quantity ?? 0;
      if (availableCount + soldCount + heldCount > totalCount) {
        throw new ConflictException(
          "Available inventory plus reservations and active holds cannot exceed total inventory",
        );
      }
      const blockedCount = totalCount - availableCount - soldCount - heldCount;
      return tx.roomInventory.update({
        where: { resortId_roomTypeId_date: { resortId, roomTypeId, date } },
        data: { totalCount, availableCount, soldCount, blockedCount, status },
      });
    });
  }

  async guests(resortId: string, queryValue?: string) {
    const query = optionalText(queryValue, "Search", 120);
    return this.prisma.guest.findMany({
      where: {
        resortId,
        deletedAt: null,
        ...(query
          ? {
              OR: [
                { firstName: { contains: query, mode: "insensitive" as const } },
                { lastName: { contains: query, mode: "insensitive" as const } },
                { email: { contains: query, mode: "insensitive" as const } },
                { phone: { contains: query, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      include: { _count: { select: { bookings: true } } },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      take: 100,
    });
  }

  async createGuest(resortId: string, body: Record<string, unknown>) {
    const email = optionalText(body.email, "Email", 254)?.toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException("Invalid email address");
    }
    return this.prisma.guest.create({
      data: {
        resortId,
        firstName: requiredText(body.firstName, "First name", 100),
        lastName: requiredText(body.lastName, "Last name", 100),
        email,
        phone: optionalText(body.phone, "Phone", 40),
      },
    });
  }

  async updateGuest(resortId: string, id: string, body: Record<string, unknown>) {
    const current = await this.prisma.guest.findFirst({ where: { id, resortId, deletedAt: null } });
    if (!current) throw new NotFoundException("Guest not found");
    const data: Prisma.GuestUpdateInput = {};
    if (body.firstName !== undefined)
      data.firstName = requiredText(body.firstName, "First name", 100);
    if (body.lastName !== undefined) data.lastName = requiredText(body.lastName, "Last name", 100);
    if (body.email !== undefined) {
      const email = optionalText(body.email, "Email", 254)?.toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        throw new BadRequestException("Invalid email address");
      data.email = email ?? null;
    }
    if (body.phone !== undefined) data.phone = optionalText(body.phone, "Phone", 40) ?? null;
    return this.prisma.guest.update({ where: { id }, data });
  }

  async archiveGuest(resortId: string, id: string) {
    const result = await this.prisma.guest.updateMany({
      where: { id, resortId, deletedAt: null },
      data: { status: "archived", deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException("Guest not found");
  }

  async coupons(resortId: string) {
    return this.prisma.coupon.findMany({
      where: { resortId, deletedAt: null },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
  }

  async createCoupon(resortId: string, body: Record<string, unknown>) {
    const type = requiredText(body.type, "Coupon type", 20);
    if (!["percentage", "fixed"].includes(type))
      throw new BadRequestException("Coupon type must be percentage or fixed");
    const value = positiveNumber(body.value, "Coupon value");
    if (type === "percentage" && value > 100)
      throw new BadRequestException("Percentage cannot exceed 100");
    const maxUses =
      body.maxUses === undefined || body.maxUses === null || body.maxUses === ""
        ? null
        : Math.floor(positiveNumber(body.maxUses, "Maximum uses"));
    const startAt = body.startAt ? new Date(String(body.startAt)) : null;
    const endAt = body.endAt ? new Date(String(body.endAt)) : null;
    if (
      (startAt && !Number.isFinite(startAt.getTime())) ||
      (endAt && !Number.isFinite(endAt.getTime()))
    ) {
      throw new BadRequestException("Coupon dates must be valid timestamps");
    }
    if (startAt && endAt && endAt <= startAt)
      throw new BadRequestException("End date must follow start date");
    return this.prisma.coupon.create({
      data: {
        resortId,
        code: requiredText(body.code, "Coupon code", 40).toUpperCase(),
        type,
        value: new Prisma.Decimal(value),
        startAt,
        endAt,
        maxUses,
      },
    });
  }

  async updateCoupon(resortId: string, id: string, body: Record<string, unknown>) {
    const current = await this.prisma.coupon.findFirst({
      where: { id, resortId, deletedAt: null },
    });
    if (!current) throw new NotFoundException("Coupon not found");
    const data: Prisma.CouponUpdateInput = {};
    if (body.status !== undefined) {
      const status = requiredText(body.status, "Status", 40);
      if (!["active", "inactive"].includes(status))
        throw new BadRequestException("Unsupported coupon status");
      data.status = status;
    }
    if (body.value !== undefined) {
      const value = positiveNumber(body.value, "Coupon value");
      if (current.type === "percentage" && value > 100)
        throw new BadRequestException("Percentage cannot exceed 100");
      data.value = new Prisma.Decimal(value);
    }
    return this.prisma.coupon.update({ where: { id }, data });
  }

  async deleteCoupon(resortId: string, id: string) {
    const result = await this.prisma.coupon.updateMany({
      where: { id, resortId, deletedAt: null },
      data: { status: "inactive", deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException("Coupon not found");
  }

  async configuration(resortId: string) {
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { id: true, name: true, timezone: true, currency: true, slug: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    return resort;
  }

  async bookingSettings(resortId: string) {
    return this.prisma.bookingSettings.upsert({
      where: { resortId },
      create: { resortId },
      update: {},
    });
  }

  async updateBookingSettings(resortId: string, actorId: string, body: Record<string, unknown>) {
    const before = await this.bookingSettings(resortId);
    const data: Prisma.BookingSettingsUpdateInput = {};
    if (body.taxRate !== undefined) {
      const taxRate = positiveNumber(body.taxRate, "Tax rate", true);
      if (taxRate > 100) throw new BadRequestException("Tax rate cannot exceed 100 percent");
      data.taxRate = new Prisma.Decimal(taxRate);
    }
    if (body.taxInclusive !== undefined) {
      if (typeof body.taxInclusive !== "boolean")
        throw new BadRequestException("Tax-inclusive must be true or false");
      data.taxInclusive = body.taxInclusive;
    }
    if (body.holdMinutes !== undefined) {
      const minutes = Math.floor(positiveNumber(body.holdMinutes, "Hold duration"));
      if (minutes > 60) throw new BadRequestException("Hold duration cannot exceed 60 minutes");
      data.holdMinutes = minutes;
    }
    if (body.childrenRequireAges !== undefined) {
      if (typeof body.childrenRequireAges !== "boolean")
        throw new BadRequestException("Children age requirement must be true or false");
      data.childrenRequireAges = body.childrenRequireAges;
    }
    if (body.weekendDays !== undefined) {
      if (
        !Array.isArray(body.weekendDays) ||
        body.weekendDays.some(
          (day) => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6,
        ) ||
        new Set(body.weekendDays).size !== body.weekendDays.length
      ) {
        throw new BadRequestException("Weekend days must be unique day numbers from 0 to 6");
      }
      data.weekendDays = body.weekendDays.map((day) => Number(day));
    }
    if (body.cancellationPolicy !== undefined) {
      data.cancellationPolicy = requiredText(body.cancellationPolicy, "Cancellation policy", 2000);
    }
    const after = await this.prisma.bookingSettings.update({
      where: { resortId },
      data,
    });
    await this.audit(
      resortId,
      actorId,
      "booking.settings.updated",
      "booking_settings",
      after.id,
      {
        taxRate: Number(before.taxRate),
        taxInclusive: before.taxInclusive,
        holdMinutes: before.holdMinutes,
        childrenRequireAges: before.childrenRequireAges,
        weekendDays: before.weekendDays,
        cancellationPolicy: before.cancellationPolicy,
      },
      {
        taxRate: Number(after.taxRate),
        taxInclusive: after.taxInclusive,
        holdMinutes: after.holdMinutes,
        childrenRequireAges: after.childrenRequireAges,
        weekendDays: after.weekendDays,
        cancellationPolicy: after.cancellationPolicy,
      },
    );
    return after;
  }

  async updateConfiguration(resortId: string, actorId: string, body: Record<string, unknown>) {
    const before = await this.configuration(resortId);
    const data: Prisma.ResortUpdateInput = {};
    if (body.name !== undefined) data.name = requiredText(body.name, "Resort name");
    if (body.timezone !== undefined) {
      const timezone = requiredText(body.timezone, "Time zone", 80);
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
      } catch {
        throw new BadRequestException("Invalid IANA time zone");
      }
      data.timezone = timezone;
    }
    if (body.currency !== undefined) {
      const currency = requiredText(body.currency, "Currency", 3).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency))
        throw new BadRequestException("Currency must be a three-letter code");
      data.currency = currency;
    }
    const after = await this.prisma.resort.update({ where: { id: resortId }, data });
    await this.audit(
      resortId,
      actorId,
      "resort.configuration.updated",
      "resort",
      resortId,
      before,
      {
        name: after.name,
        timezone: after.timezone,
        currency: after.currency,
        slug: after.slug,
      },
    );
    return after;
  }

  private async audit(
    resortId: string,
    actorId: string,
    action: string,
    entityType: string,
    entityId: string,
    beforeData: Prisma.InputJsonValue,
    afterData: Prisma.InputJsonValue,
  ) {
    return this.prisma.auditLog.create({
      data: { resortId, actorUserId: actorId, action, entityType, entityId, beforeData, afterData },
    });
  }
}
