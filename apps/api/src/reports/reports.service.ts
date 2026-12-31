import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import {
  allocateRecognizedRevenue,
  allocateToRoomType,
  calculateFinancials,
  CANCELLED_BOOKING_STATUSES,
  RecognizedItem,
  ReportBooking,
  ReportTransaction,
  SETTLED_PAYMENT_STATUSES,
  SETTLED_REFUND_STATUSES,
  toCents,
} from "./reports.calculations";

const DAY_MS = 86_400_000;
const MAX_REPORT_DAYS = 366;
const TERMINAL_MAINTENANCE_STATUSES = ["completed", "resolved", "closed"];

type ReportAccess = { finance: boolean; staffNames: boolean };
type RevenueValues = {
  grossBookingValue: number;
  collectedPayments: number;
  refunds: number;
  channelCommissions: number;
  recognizedRevenue: number;
};

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function dateFromKey(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function addDays(value: string, days: number): string {
  return new Date(Date.parse(`${value}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function formatDateInTimezone(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

function localMidnight(value: string, timezone: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  let candidate = target;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(candidate));
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, Number(part)]));
    const localAsUtc = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second,
    );
    const correction = target - localAsUtc;
    candidate += correction;
    if (correction === 0) break;
  }

  return new Date(candidate);
}

function currentDateInTimezone(timezone: string): string {
  return formatDateInTimezone(new Date(), timezone);
}

function parseDate(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) ||
    dateOnly(new Date(`${value}T00:00:00.000Z`)) !== value
  ) {
    throw new BadRequestException(`${label} must be a valid YYYY-MM-DD date`);
  }
  return value;
}

function optionalText(value: unknown, label: string, maxLength = 160): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return value.trim();
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function toAmount(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function emptyRevenueValues(): RevenueValues {
  return {
    grossBookingValue: 0,
    collectedPayments: 0,
    refunds: 0,
    channelCommissions: 0,
    recognizedRevenue: 0,
  };
}

function addRevenueValue(
  buckets: Map<string, RevenueValues>,
  key: string,
  metric: keyof RevenueValues,
  cents: number,
): void {
  const values = buckets.get(key) ?? emptyRevenueValues();
  values[metric] += cents;
  buckets.set(key, values);
}

function sourceLabel(source: string): string {
  if (source === "direct") return "Direct website";
  if (source === "staff") return "Front desk";
  return source;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function selectedOtaCode(channel: string | undefined): string | undefined {
  return channel?.startsWith("ota:") ? channel.slice("ota:".length) : undefined;
}

function matchesChannel(
  filter: string | undefined,
  bookingSource: string | null | undefined,
  otaCode?: string,
  otaName?: string,
): boolean {
  if (!filter) return true;
  const code = selectedOtaCode(filter);
  if (code) return normalize(code) === normalize(otaCode ?? "");
  return (
    normalize(filter) === normalize(bookingSource ?? "") ||
    normalize(filter) === normalize(otaName ?? "")
  );
}

function groupRevenueRows<T extends Record<string, unknown>>(
  rows: T[],
  periodKey: (row: T) => string,
): Array<{ period: string } & RevenueValues> {
  const grouped = new Map<string, RevenueValues>();
  for (const row of rows) {
    const key = periodKey(row);
    const totals = grouped.get(key) ?? emptyRevenueValues();
    for (const metric of Object.keys(totals) as Array<keyof RevenueValues>) {
      totals[metric] += Number(row[metric] ?? 0);
    }
    grouped.set(key, totals);
  }
  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([period, values]) => ({ period, ...values }));
}

function mondayOfWeek(value: string): string {
  const day = dateFromKey(value).getUTCDay();
  return addDays(value, -((day + 6) % 7));
}

function groupBy<T, K extends string | number>(values: T[], getKey: (value: T) => K): Map<K, T[]> {
  const grouped = new Map<K, T[]>();
  for (const value of values) {
    const key = getKey(value);
    const rows = grouped.get(key) ?? [];
    rows.push(value);
    grouped.set(key, rows);
  }
  return grouped;
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async build(resortId: string, query: Record<string, unknown>, access: ReportAccess) {
    const requestedResortId = optionalText(query.resortId, "Resort ID", 80);
    if (requestedResortId && requestedResortId !== resortId) {
      throw new ForbiddenException("Reports are scoped to the authenticated resort");
    }

    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, status: "active", deletedAt: null },
      select: { id: true, name: true, timezone: true, currency: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");

    const today = currentDateInTimezone(resort.timezone);
    const defaultFrom = addDays(today, -29);
    const from = query.from === undefined ? defaultFrom : parseDate(query.from, "From date");
    const to = query.to === undefined ? today : parseDate(query.to, "To date");
    if (from > to) throw new BadRequestException("From date must be on or before to date");
    const dayCount =
      Math.round(
        (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS,
      ) + 1;
    if (dayCount > MAX_REPORT_DAYS) {
      throw new BadRequestException(`Report range cannot exceed ${MAX_REPORT_DAYS} days`);
    }

    const roomTypeId = optionalText(query.roomTypeId, "Room category ID", 80);
    if (roomTypeId && !isUuid(roomTypeId)) {
      throw new BadRequestException("Room category ID must be a UUID");
    }
    const channel = optionalText(query.channel, "Channel", 160);
    const nextDay = addDays(to, 1);
    const startAt = localMidnight(from, resort.timezone);
    const endAt = localMidnight(nextDay, resort.timezone);
    const dateStart = dateFromKey(from);
    const dateEnd = dateFromKey(nextDay);
    const timeRange = { gte: startAt, lt: endAt };

    const [roomTypes, otaConnections, bookingSourceGroups] = await Promise.all([
      this.prisma.roomType.findMany({
        where: { resortId, status: "active", archivedAt: null, deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      this.prisma.oTAConnection.findMany({
        where: { resortId, deletedAt: null },
        select: {
          status: true,
          channel: { select: { code: true, name: true } },
        },
        orderBy: { name: "asc" },
      }),
      this.prisma.booking.groupBy({
        by: ["source"],
        where: { resortId, deletedAt: null },
        orderBy: { source: "asc" },
      }),
    ]);
    if (roomTypeId && !roomTypes.some((roomType) => roomType.id === roomTypeId)) {
      throw new NotFoundException("Room category not found for this resort");
    }

    const bookingWhere: Prisma.BookingWhereInput = {
      resortId,
      deletedAt: null,
      ...(roomTypeId ? { items: { some: { roomTypeId } } } : {}),
      ...(channel ? { source: channel } : {}),
    };
    const [
      createdBookings,
      recognizedItems,
      inventory,
      enquiries,
      newGuests,
      housekeepingTasks,
      maintenanceTasks,
      serviceRequests,
      campaigns,
      otaReservations,
      commissionRows,
      paymentRows,
      refundRows,
    ] = await Promise.all([
      this.prisma.booking.findMany({
        where: { ...bookingWhere, createdAt: timeRange },
        select: {
          id: true,
          status: true,
          source: true,
          currency: true,
          total: true,
          createdAt: true,
          checkIn: true,
          checkOut: true,
          guestId: true,
          items: {
            select: {
              roomTypeId: true,
              subtotal: true,
              tax: true,
            },
          },
          payments: {
            select: {
              status: true,
              amount: true,
              currency: true,
              refunds: { select: { status: true, amount: true, currency: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      access.finance
        ? this.prisma.bookingItem.findMany({
            where: {
              resortId,
              status: "active",
              checkIn: { lt: dateEnd },
              checkOut: { gt: dateStart },
              ...(roomTypeId ? { roomTypeId } : {}),
              booking: {
                resortId,
                status: "checked_out",
                deletedAt: null,
                ...(channel ? { source: channel } : {}),
              },
            },
            select: {
              subtotal: true,
              checkIn: true,
              checkOut: true,
              roomTypeId: true,
              roomType: { select: { name: true } },
              booking: { select: { currency: true, source: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.roomInventory.findMany({
        where: {
          resortId,
          date: { gte: dateStart, lt: dateEnd },
          ...(roomTypeId ? { roomTypeId } : {}),
        },
        select: {
          roomTypeId: true,
          date: true,
          totalCount: true,
          availableCount: true,
          soldCount: true,
          blockedCount: true,
        },
        orderBy: [{ date: "asc" }, { roomTypeId: "asc" }],
      }),
      this.prisma.enquiry.findMany({
        where: { resortId, createdAt: timeRange },
        select: { guestId: true, source: true, status: true, createdAt: true },
      }),
      this.prisma.guest.findMany({
        where: {
          resortId,
          deletedAt: null,
          createdAt: timeRange,
        },
        select: { source: true, guestType: true, isVip: true },
      }),
      this.prisma.housekeepingTask.findMany({
        where: {
          resortId,
          createdAt: timeRange,
          ...(roomTypeId ? { room: { roomTypeId } } : {}),
        },
        select: {
          status: true,
          createdAt: true,
          startedAt: true,
          completedAt: true,
          assignedTo: access.staffNames ? { select: { id: true, displayName: true } } : false,
        },
      }),
      this.prisma.maintenanceTask.findMany({
        where: {
          resortId,
          createdAt: timeRange,
          ...(roomTypeId ? { room: { is: { roomTypeId } } } : {}),
        },
        select: {
          status: true,
          createdAt: true,
          startedAt: true,
          completedAt: true,
          assignedTo: access.staffNames ? { select: { id: true, displayName: true } } : false,
        },
      }),
      this.prisma.serviceRequest.findMany({
        where: { resortId, requestedAt: timeRange },
        select: {
          requestType: true,
          status: true,
          requestedAt: true,
          booking: {
            select: {
              source: true,
              items: { select: { roomTypeId: true } },
            },
          },
        },
      }),
      this.prisma.campaign.findMany({
        where: {
          resortId,
          deletedAt: null,
          createdAt: timeRange,
        },
        select: { name: true, channel: true, status: true, startAt: true, endAt: true },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.oTAReservation.findMany({
        where: { resortId, receivedAt: timeRange },
        select: {
          status: true,
          currency: true,
          total: true,
          receivedAt: true,
          connection: {
            select: { channel: { select: { code: true, name: true } } },
          },
        },
      }),
      access.finance
        ? this.prisma.oTACommission.findMany({
            where: { resortId, createdAt: timeRange },
            select: {
              status: true,
              amount: true,
              currency: true,
              createdAt: true,
              connection: {
                select: { channel: { select: { code: true, name: true } } },
              },
              booking: {
                select: {
                  source: true,
                  items: { select: { roomTypeId: true, subtotal: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      access.finance
        ? this.prisma.payment.findMany({
            where: {
              resortId,
              status: { in: SETTLED_PAYMENT_STATUSES },
              paidAt: timeRange,
              booking: bookingWhere,
            },
            select: {
              status: true,
              amount: true,
              currency: true,
              paidAt: true,
              booking: {
                select: {
                  source: true,
                  items: { select: { roomTypeId: true, subtotal: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      access.finance
        ? this.prisma.refund.findMany({
            where: {
              resortId,
              status: { in: SETTLED_REFUND_STATUSES },
              processedAt: timeRange,
              booking: bookingWhere,
            },
            select: {
              status: true,
              amount: true,
              currency: true,
              processedAt: true,
              booking: {
                select: {
                  source: true,
                  items: { select: { roomTypeId: true, subtotal: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const serviceRequestRows = serviceRequests.filter((row) => {
      if (roomTypeId && !row.booking?.items.some((item) => item.roomTypeId === roomTypeId)) {
        return false;
      }
      return matchesChannel(channel, row.booking?.source);
    });

    const selectedCommissions = commissionRows.filter((row) => {
      if (
        !matchesChannel(
          channel,
          row.booking?.source,
          row.connection.channel.code,
          row.connection.channel.name,
        )
      ) {
        return false;
      }
      if (roomTypeId && !row.booking?.items.some((item) => item.roomTypeId === roomTypeId)) {
        return false;
      }
      return true;
    });

    const selectedOtaReservations = roomTypeId
      ? []
      : otaReservations.filter((row) =>
          matchesChannel(
            channel,
            undefined,
            row.connection.channel.code,
            row.connection.channel.name,
          ),
        );

    const recognized = recognizedItems.map((item) => ({
      subtotal: item.subtotal,
      currency: item.booking.currency,
      checkIn: item.checkIn,
      checkOut: item.checkOut,
      roomTypeId: item.roomTypeId,
      roomTypeName: item.roomType.name,
    }));
    const financial = access.finance
      ? calculateFinancials({
          resortCurrency: resort.currency,
          bookings: createdBookings as ReportBooking[],
          collectedPayments: paymentRows.map((payment) => ({
            status: payment.status,
            amount: payment.amount,
            currency: payment.currency,
            date: payment.paidAt,
            booking: payment.booking,
          })) as ReportTransaction[],
          refunds: refundRows.map((refund) => ({
            status: refund.status,
            amount: refund.amount,
            currency: refund.currency,
            date: refund.processedAt,
            booking: refund.booking,
          })) as ReportTransaction[],
          commissions: selectedCommissions.map((commission) => ({
            status: commission.status,
            amount: commission.amount,
            currency: commission.currency,
            date: commission.createdAt,
            booking: commission.booking,
          })) as ReportTransaction[],
          recognizedItems: recognized as RecognizedItem[],
          from,
          to,
          roomTypeId,
        })
      : null;

    const activeBookings = createdBookings.filter(
      (booking) => !CANCELLED_BOOKING_STATUSES.includes(booking.status),
    );
    const cancelledBookings = createdBookings.filter((booking) =>
      CANCELLED_BOOKING_STATUSES.includes(booking.status),
    );
    const baseCurrencyBookings = activeBookings.filter(
      (booking) => booking.currency === resort.currency,
    );
    const bookingSourcesByValue = groupBy(createdBookings, (booking) => booking.source);
    const bookingSources = [...bookingSourcesByValue.entries()]
      .map(([source, rows]) => ({
        source,
        label: sourceLabel(source),
        bookings: rows.length,
        grossBookingValue: access.finance
          ? toAmount(
              rows.reduce(
                (sum, booking) =>
                  sum +
                  (booking.currency === resort.currency
                    ? allocateToRoomType(booking.total, booking.items, roomTypeId)
                    : 0),
                0,
              ),
            )
          : null,
        currency: resort.currency,
      }))
      .sort((left, right) => right.bookings - left.bookings);

    const enquiryGuestIds = new Set(
      enquiries.flatMap((enquiry) => (enquiry.guestId ? [enquiry.guestId] : [])),
    );
    const qualifyingBookingGuests = new Set(
      activeBookings
        .filter((booking) => enquiryGuestIds.has(booking.guestId))
        .map((booking) => booking.guestId),
    );
    const convertedEnquiryGuests = new Set(
      enquiries
        .filter((enquiry) => enquiry.guestId)
        .filter((enquiry) =>
          activeBookings.some(
            (booking) =>
              booking.guestId === enquiry.guestId && booking.createdAt >= enquiry.createdAt,
          ),
        )
        .map((enquiry) => enquiry.guestId!),
    );
    const enquiryConversionDenominator = enquiryGuestIds.size;
    const enquiriesConverted = [...convertedEnquiryGuests].filter((guestId) =>
      qualifyingBookingGuests.has(guestId),
    ).length;

    const bookingGuestIds = [...new Set(activeBookings.map((booking) => booking.guestId))];
    const guestBookingCounts = bookingGuestIds.length
      ? await this.prisma.booking.groupBy({
          by: ["guestId"],
          where: {
            resortId,
            deletedAt: null,
            guestId: { in: bookingGuestIds },
            status: { notIn: CANCELLED_BOOKING_STATUSES },
          },
          _count: { _all: true },
        })
      : [];
    const repeatGuestCount = guestBookingCounts.filter((row) => row._count._all > 1).length;

    const dates = Array.from({ length: dayCount }, (_, index) => addDays(from, index));
    const inventoryByDate = groupBy(inventory, (row) => dateOnly(row.date));
    const dailyOccupancy = dates.map((date) => {
      const rows = inventoryByDate.get(date) ?? [];
      const totalRooms = rows.reduce((sum, row) => sum + row.totalCount, 0);
      const soldRooms = rows.reduce((sum, row) => sum + row.soldCount, 0);
      const availableRooms = rows.reduce((sum, row) => sum + row.availableCount, 0);
      const blockedRooms = rows.reduce((sum, row) => sum + row.blockedCount, 0);
      const sellableRooms = Math.max(0, totalRooms - blockedRooms);
      return {
        date,
        totalRooms,
        soldRooms,
        availableRooms,
        blockedRooms,
        occupancyRate:
          rows.length && sellableRooms
            ? Number(((soldRooms / sellableRooms) * 100).toFixed(2))
            : null,
        inventoryTracked: rows.length > 0,
      };
    });
    const monthlyOccupancy = [...groupBy(dailyOccupancy, (row) => row.date.slice(0, 7)).entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([month, rows]) => {
        const totalRooms = rows.reduce((sum, row) => sum + row.totalRooms, 0);
        const soldRooms = rows.reduce((sum, row) => sum + row.soldRooms, 0);
        const blockedRooms = rows.reduce((sum, row) => sum + row.blockedRooms, 0);
        const availableRooms = rows.reduce((sum, row) => sum + row.availableRooms, 0);
        const sellableRooms = Math.max(0, totalRooms - blockedRooms);
        return {
          month,
          totalRoomNights: totalRooms,
          soldRoomNights: soldRooms,
          availableRoomNights: availableRooms,
          blockedRoomNights: blockedRooms,
          occupancyRate: sellableRooms
            ? Number(((soldRooms / sellableRooms) * 100).toFixed(2))
            : null,
        };
      });

    const inventoryByRoomType = groupBy(inventory, (row) => row.roomTypeId);
    const recognizedByRoomType = new Map<string, number>();
    for (const item of recognized) {
      if (item.currency !== resort.currency) continue;
      const daily = allocateRecognizedRevenue([item], from, to).get(item.currency);
      recognizedByRoomType.set(
        item.roomTypeId,
        (recognizedByRoomType.get(item.roomTypeId) ?? 0) +
          [...(daily?.values() ?? [])].reduce((sum, cents) => sum + cents, 0),
      );
    }
    const roomCategoryPerformance = roomTypes.map((roomType) => {
      const rows = inventoryByRoomType.get(roomType.id) ?? [];
      const totalRoomNights = rows.reduce((sum, row) => sum + row.totalCount, 0);
      const soldRoomNights = rows.reduce((sum, row) => sum + row.soldCount, 0);
      const availableRoomNights = rows.reduce((sum, row) => sum + row.availableCount, 0);
      const blockedRoomNights = rows.reduce((sum, row) => sum + row.blockedCount, 0);
      const sellableRoomNights = Math.max(0, totalRoomNights - blockedRoomNights);
      return {
        roomTypeId: roomType.id,
        roomTypeName: roomType.name,
        totalRoomNights,
        soldRoomNights,
        availableRoomNights,
        blockedRoomNights,
        occupancyRate: sellableRoomNights
          ? Number(((soldRoomNights / sellableRoomNights) * 100).toFixed(2))
          : null,
        recognizedRevenue: access.finance
          ? toAmount(recognizedByRoomType.get(roomType.id) ?? 0)
          : null,
        currency: resort.currency,
        inventoryTracked: rows.length > 0,
      };
    });

    const financialSeries = access.finance
      ? this.buildFinancialSeries({
          dates,
          timezone: resort.timezone,
          currency: resort.currency,
          bookings: createdBookings,
          payments: paymentRows,
          refunds: refundRows,
          commissions: selectedCommissions,
          recognizedDaily: financial!.recognizedDaily.get(resort.currency) ?? new Map(),
          roomTypeId,
        })
      : null;

    const commissionByChannel = access.finance
      ? this.buildCommissionBreakdown(selectedCommissions, roomTypeId)
      : [];
    const otaIntake = this.buildOtaIntake(selectedOtaReservations);
    const marketingSourceRows = groupBy(newGuests, (guest) => guest.source ?? "unknown");
    const guestSegments = groupBy(newGuests, (guest) => guest.guestType);
    const guestSegmentRows = [...guestSegments.entries()].map(([segment, rows]) => ({
      segment,
      guests: rows.length,
    }));
    const vipGuestCount = newGuests.filter((guest) => guest.isVip).length;
    if (vipGuestCount) guestSegmentRows.push({ segment: "VIP", guests: vipGuestCount });
    const campaignRows = campaigns;
    const operationsStaffPerformance = access.staffNames
      ? this.buildStaffPerformance(housekeepingTasks, maintenanceTasks)
      : [];

    return {
      resort,
      filters: { from, to, roomTypeId: roomTypeId ?? null, channel: channel ?? null },
      options: {
        roomTypes,
        channels: [
          ...bookingSourceGroups.map((row) => ({
            value: row.source,
            label: sourceLabel(row.source),
            type: "booking_source" as const,
          })),
          ...otaConnections.map((connection) => ({
            value: `ota:${connection.channel.code}`,
            label: connection.channel.name,
            type: "ota" as const,
          })),
        ].filter(
          (option, index, all) =>
            all.findIndex((candidate) => candidate.value === option.value) === index,
        ),
      },
      definitions: {
        grossBookingValue:
          "Reservation total by booking creation date, including reservations later cancelled.",
        collectedPayments: "Successful payment transactions by their paid timestamp.",
        refunds: "Successful refund transactions by their processed timestamp.",
        channelCommissions: "Recorded OTA commission rows by record creation timestamp.",
        recognizedRevenue:
          "Room-item subtotal allocated across stay nights only after the booking is checked out; taxes are excluded.",
        netRevenue:
          "Recognized lodging revenue less processed refunds and recorded channel commissions for the selected dates.",
        outstandingBalances:
          "Current remaining balance for non-cancelled bookings created in the selected period.",
        occupancy:
          "Sold room-nights divided by total room-nights less blocked inventory, using persisted room inventory snapshots.",
        seasonalOccupancy:
          "Seasonal comparison is shown by calendar month because no custom resort season calendar is configured.",
      },
      financial: access.finance
        ? {
            currency: resort.currency,
            totals: financial!.totals,
            byCurrency: financial!.byCurrency,
            daily: financialSeries!.daily,
            weekly: financialSeries!.weekly,
            monthly: financialSeries!.monthly,
            bookingSources,
            commissionByChannel,
          }
        : null,
      occupancy: {
        daily: dailyOccupancy,
        monthly: monthlyOccupancy,
        roomCategories: roomCategoryPerformance,
      },
      bookings: {
        total: createdBookings.length,
        active: activeBookings.length,
        cancelled: cancelledBookings.length,
        direct: activeBookings.filter((booking) => booking.source === "direct").length,
        ota: activeBookings.filter((booking) => this.isOtaSource(booking.source, otaConnections))
          .length,
        cancellationRate: createdBookings.length
          ? Number(((cancelledBookings.length / createdBookings.length) * 100).toFixed(2))
          : null,
        averageLeadTimeDays: this.average(
          activeBookings.map((booking) => {
            const createdDate = formatDateInTimezone(booking.createdAt, resort.timezone);
            return Math.max(
              0,
              Math.round(
                (Date.parse(`${dateOnly(booking.checkIn)}T00:00:00.000Z`) -
                  Date.parse(`${createdDate}T00:00:00.000Z`)) /
                  DAY_MS,
              ),
            );
          }),
        ),
        averageLengthOfStayNights: this.average(
          activeBookings.map(
            (booking) =>
              (Date.parse(`${dateOnly(booking.checkOut)}T00:00:00.000Z`) -
                Date.parse(`${dateOnly(booking.checkIn)}T00:00:00.000Z`)) /
              DAY_MS,
          ),
        ),
        averageBookingValue:
          access.finance && baseCurrencyBookings.length
            ? toAmount(
                baseCurrencyBookings.reduce(
                  (sum, booking) =>
                    sum + allocateToRoomType(booking.total, booking.items, roomTypeId),
                  0,
                ) / baseCurrencyBookings.length,
              )
            : null,
        currency: resort.currency,
        sourceBreakdown: bookingSources,
        conversion: {
          websiteSessionsTracked: false,
          bookingConversionRate: null,
          bookingConversionNote:
            "Website sessions and booking funnel events are not recorded, so a session-to-booking rate is unavailable.",
        },
      },
      marketing: {
        enquiryConversion: {
          enquiries: enquiries.length,
          guestLinkedEnquiries: enquiryConversionDenominator,
          convertedGuests: enquiriesConverted,
          rate: enquiryConversionDenominator
            ? Number(((enquiriesConverted / enquiryConversionDenominator) * 100).toFixed(2))
            : null,
          attributionNote:
            "Conversion counts distinct guest-linked enquiries followed by a non-cancelled booking in the selected period; enquiries are not linked to room-category intent.",
        },
        guestAcquisitionSource: [...marketingSourceRows.entries()]
          .map(([source, rows]) => ({ source, guests: rows.length }))
          .sort((left, right) => right.guests - left.guests),
        repeatGuestRate: bookingGuestIds.length
          ? Number(((repeatGuestCount / bookingGuestIds.length) * 100).toFixed(2))
          : null,
        repeatGuestCount,
        bookedGuestCount: bookingGuestIds.length,
        guestSegments: guestSegmentRows,
        campaigns: campaignRows.map((campaign) => ({
          name: campaign.name,
          channel: campaign.channel,
          status: campaign.status,
          startAt: campaign.startAt,
          endAt: campaign.endAt,
          deliveryCount: null,
          conversionCount: null,
          performanceTracked: false,
        })),
        campaignTrackingNote:
          "Campaign records contain no delivery, engagement, or booking-attribution events; performance metrics are not tracked.",
      },
      operations: {
        housekeeping: this.summarizeTasks(
          housekeepingTasks,
          ["completed"],
          ["cancelled", "canceled"],
        ),
        maintenance: this.summarizeTasks(maintenanceTasks, TERMINAL_MAINTENANCE_STATUSES, [
          "cancelled",
          "canceled",
        ]),
        staffPerformance: operationsStaffPerformance,
        staffPerformanceAvailable: access.staffNames,
        serviceRequestTrends: this.buildServiceRequestTrends(serviceRequestRows, resort.timezone),
      },
      channels: {
        bookingSources,
        otaIntake,
        commissionByChannel,
        note: roomTypeId
          ? "OTA intake is omitted when filtering by room category because incoming OTA records are not linked to room categories or confirmed bookings."
          : "OTA reservation intake is shown separately from resort bookings because incoming OTA records are not linked to confirmed booking records.",
      },
    };
  }

  private buildFinancialSeries(input: {
    dates: string[];
    timezone: string;
    currency: string;
    bookings: Array<{
      total: Prisma.Decimal;
      currency: string;
      source: string;
      createdAt: Date;
      items: Array<{ roomTypeId: string; subtotal: Prisma.Decimal }>;
    }>;
    payments: Array<{
      amount: Prisma.Decimal;
      currency: string;
      paidAt: Date | null;
      booking: { source: string; items: Array<{ roomTypeId: string; subtotal: Prisma.Decimal }> };
    }>;
    refunds: Array<{
      amount: Prisma.Decimal;
      currency: string;
      processedAt: Date | null;
      booking: { source: string; items: Array<{ roomTypeId: string; subtotal: Prisma.Decimal }> };
    }>;
    commissions: Array<{
      amount: Prisma.Decimal;
      currency: string;
      createdAt: Date;
      booking: {
        source: string;
        items: Array<{ roomTypeId: string; subtotal: Prisma.Decimal }>;
      } | null;
    }>;
    recognizedDaily: Map<string, number>;
    roomTypeId?: string;
  }) {
    const buckets = new Map<string, RevenueValues>(
      input.dates.map((date) => [date, emptyRevenueValues()]),
    );
    for (const booking of input.bookings) {
      if (booking.currency !== input.currency) continue;
      addRevenueValue(
        buckets,
        formatDateInTimezone(booking.createdAt, input.timezone),
        "grossBookingValue",
        allocateToRoomType(booking.total, booking.items, input.roomTypeId),
      );
    }
    for (const payment of input.payments) {
      if (!payment.paidAt || payment.currency !== input.currency) continue;
      addRevenueValue(
        buckets,
        formatDateInTimezone(payment.paidAt, input.timezone),
        "collectedPayments",
        allocateToRoomType(payment.amount, payment.booking.items, input.roomTypeId),
      );
    }
    for (const refund of input.refunds) {
      if (!refund.processedAt || refund.currency !== input.currency) continue;
      addRevenueValue(
        buckets,
        formatDateInTimezone(refund.processedAt, input.timezone),
        "refunds",
        allocateToRoomType(refund.amount, refund.booking.items, input.roomTypeId),
      );
    }
    for (const commission of input.commissions) {
      if (commission.currency !== input.currency) continue;
      addRevenueValue(
        buckets,
        formatDateInTimezone(commission.createdAt, input.timezone),
        "channelCommissions",
        commission.booking
          ? allocateToRoomType(commission.amount, commission.booking.items, input.roomTypeId)
          : input.roomTypeId
            ? 0
            : toCents(commission.amount),
      );
    }
    for (const [date, cents] of input.recognizedDaily) {
      addRevenueValue(buckets, date, "recognizedRevenue", cents);
    }

    const daily = [...buckets.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([date, values]) => ({
        date,
        grossBookingValue: toAmount(values.grossBookingValue),
        collectedPayments: toAmount(values.collectedPayments),
        refunds: toAmount(values.refunds),
        channelCommissions: toAmount(values.channelCommissions),
        recognizedRevenue: toAmount(values.recognizedRevenue),
      }));
    return {
      daily,
      weekly: groupRevenueRows(daily, (row) => mondayOfWeek(row.date)),
      monthly: groupRevenueRows(daily, (row) => row.date.slice(0, 7)),
    };
  }

  private buildCommissionBreakdown(
    rows: Array<{
      status: string;
      amount: Prisma.Decimal;
      currency: string;
      connection: { channel: { name: string } };
      booking: { items: Array<{ roomTypeId: string; subtotal: Prisma.Decimal }> } | null;
    }>,
    roomTypeId?: string,
  ) {
    const grouped = new Map<
      string,
      { channel: string; currency: string; commission: number; statuses: Map<string, number> }
    >();
    for (const row of rows) {
      const key = `${row.connection.channel.name}\u0000${row.currency}`;
      const value = grouped.get(key) ?? {
        channel: row.connection.channel.name,
        currency: row.currency,
        commission: 0,
        statuses: new Map<string, number>(),
      };
      value.commission += row.booking
        ? allocateToRoomType(row.amount, row.booking.items, roomTypeId)
        : roomTypeId
          ? 0
          : toCents(row.amount);
      value.statuses.set(row.status, (value.statuses.get(row.status) ?? 0) + 1);
      grouped.set(key, value);
    }
    return [...grouped.values()]
      .map((row) => ({
        channel: row.channel,
        currency: row.currency,
        commission: toAmount(row.commission),
        statuses: Object.fromEntries(row.statuses),
      }))
      .sort((left, right) => right.commission - left.commission);
  }

  private buildOtaIntake(
    rows: Array<{
      status: string;
      currency: string;
      total: Prisma.Decimal;
      connection: { channel: { code: string; name: string } };
    }>,
  ) {
    const grouped = new Map<
      string,
      {
        channel: string;
        code: string;
        reservations: number;
        byCurrency: Map<string, number>;
        statuses: Map<string, number>;
      }
    >();
    for (const row of rows) {
      const code = row.connection.channel.code;
      const name = row.connection.channel.name;
      const value = grouped.get(code) ?? {
        channel: name,
        code,
        reservations: 0,
        byCurrency: new Map<string, number>(),
        statuses: new Map<string, number>(),
      };
      value.reservations += 1;
      value.byCurrency.set(
        row.currency,
        (value.byCurrency.get(row.currency) ?? 0) + toCents(row.total),
      );
      value.statuses.set(row.status, (value.statuses.get(row.status) ?? 0) + 1);
      grouped.set(code, value);
    }
    return [...grouped.values()].map((row) => ({
      channel: row.channel,
      code: row.code,
      reservations: row.reservations,
      byCurrency: Object.fromEntries(
        [...row.byCurrency.entries()].map(([currency, cents]) => [currency, toAmount(cents)]),
      ),
      statuses: Object.fromEntries(row.statuses),
    }));
  }

  private buildStaffPerformance(
    housekeeping: Array<{
      status: string;
      assignedTo: { id: string; displayName: string | null } | null;
    }>,
    maintenance: Array<{
      status: string;
      assignedTo: { id: string; displayName: string | null } | null;
    }>,
  ) {
    const assignedTasks = [
      ...housekeeping.map((task) => ({ ...task, kind: "housekeeping" })),
      ...maintenance.map((task) => ({ ...task, kind: "maintenance" })),
    ].filter((task) => task.assignedTo);
    const grouped = groupBy(assignedTasks, (task) => task.assignedTo!.id);
    return [...grouped.entries()]
      .map(([staffId, rows]) => ({
        staffId,
        staffName: rows.find((row) => row.assignedTo?.displayName)?.assignedTo?.displayName ?? "",
        tasks: rows.length,
        completed: rows.filter((row) =>
          row.kind === "housekeeping"
            ? row.status === "completed"
            : TERMINAL_MAINTENANCE_STATUSES.includes(row.status),
        ).length,
        completionRate: rows.length
          ? Number(
              (
                (rows.filter((row) =>
                  row.kind === "housekeeping"
                    ? row.status === "completed"
                    : TERMINAL_MAINTENANCE_STATUSES.includes(row.status),
                ).length /
                  rows.length) *
                100
              ).toFixed(2),
            )
          : null,
      }))
      .sort((left, right) => right.tasks - left.tasks);
  }

  private summarizeTasks(
    rows: Array<{
      status: string;
      startedAt: Date | null;
      completedAt: Date | null;
    }>,
    completedStatuses: string[],
    excludedStatuses: string[],
  ) {
    const completed = rows.filter((row) => completedStatuses.includes(row.status));
    const durations = completed.flatMap((row) =>
      row.startedAt && row.completedAt && row.completedAt >= row.startedAt
        ? [(row.completedAt.getTime() - row.startedAt.getTime()) / 3_600_000]
        : [],
    );
    return {
      tasks: rows.length,
      completed: completed.length,
      open: rows.filter(
        (row) => !completedStatuses.includes(row.status) && !excludedStatuses.includes(row.status),
      ).length,
      completionRate: rows.length
        ? Number(((completed.length / rows.length) * 100).toFixed(2))
        : null,
      averageCompletionHours: this.average(durations),
      statuses: Object.fromEntries(
        [...groupBy(rows, (row) => row.status).entries()].map(([status, tasks]) => [
          status,
          tasks.length,
        ]),
      ),
    };
  }

  private buildServiceRequestTrends(
    rows: Array<{
      requestType: string;
      status: string;
      requestedAt: Date;
    }>,
    timezone: string,
  ) {
    const grouped = groupBy(
      rows,
      (row) => `${formatDateInTimezone(row.requestedAt, timezone)}\u0000${row.requestType}`,
    );
    return [...grouped.entries()]
      .map(([key, requests]) => {
        const [date, requestType] = key.split("\u0000");
        return {
          date,
          requestType,
          requests: requests.length,
          statuses: Object.fromEntries(
            [...groupBy(requests, (request) => request.status).entries()].map(
              ([status, statusRows]) => [status, statusRows.length],
            ),
          ),
        };
      })
      .sort((left, right) => left.date.localeCompare(right.date));
  }

  private isOtaSource(
    source: string,
    connections: Array<{ channel: { code: string; name: string } }>,
  ): boolean {
    const normalizedSource = normalize(source);
    return (
      normalizedSource.startsWith("ota") ||
      connections.some(
        (connection) =>
          normalizedSource === normalize(connection.channel.code) ||
          normalizedSource === normalize(connection.channel.name),
      )
    );
  }

  private average(values: number[]): number | null {
    return values.length
      ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2))
      : null;
  }
}
