import { BadRequestException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import { OperationsService } from "./operations.service";

describe("OperationsService dashboard", () => {
  const fixedNow = new Date("2026-03-15T12:00:00.000Z");
  let service: OperationsService;
  let prisma: {
    resort: { findFirst: jest.Mock };
    booking: { count: jest.Mock; findMany: jest.Mock; groupBy: jest.Mock };
    room: { count: jest.Mock };
    bookingItem: { findMany: jest.Mock };
    payment: { findMany: jest.Mock };
    refund: { aggregate: jest.Mock };
  };

  beforeEach(async () => {
    jest.useFakeTimers().setSystemTime(fixedNow);
    prisma = {
      resort: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ name: "Test Resort", timezone: "UTC", currency: "USD" }),
      },
      booking: {
        count: jest.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(2).mockResolvedValueOnce(1),
        findMany: jest.fn(),
        groupBy: jest.fn().mockResolvedValue([{ source: "direct", _count: { _all: 4 } }]),
      },
      room: { count: jest.fn().mockResolvedValue(10) },
      bookingItem: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ quantity: 3 }])
          .mockResolvedValueOnce([
            {
              checkIn: new Date("2026-03-01T00:00:00.000Z"),
              checkOut: new Date("2026-03-04T00:00:00.000Z"),
              quantity: 2,
              subtotal: new Prisma.Decimal("900.00"),
            },
          ]),
      },
      payment: {
        findMany: jest.fn().mockResolvedValue([{ amount: new Prisma.Decimal("600.00") }]),
      },
      refund: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: new Prisma.Decimal("100.00") } }),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [OperationsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(OperationsService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("calculates room occupancy and monthly financial metrics from resort-scoped records", async () => {
    prisma.booking.findMany
      .mockResolvedValueOnce([
        {
          total: new Prisma.Decimal("400.00"),
          payments: [
            {
              amount: new Prisma.Decimal("100.00"),
              status: "paid",
              refunds: [{ amount: new Prisma.Decimal("25.00"), status: "succeeded" }],
            },
          ],
        },
      ])
      .mockResolvedValueOnce([{ id: "recent" }])
      .mockResolvedValueOnce([{ id: "arrival" }])
      .mockResolvedValueOnce([{ id: "departure" }]);

    const result = await service.dashboard("resort-a", true, true);

    expect(result.metrics).toEqual({
      totalReservations: 7,
      arrivalsToday: 2,
      departuresToday: 1,
      occupancy: 30,
      monthlyRevenue: 500,
      outstandingPayments: 325,
      averageDailyRate: 150,
      revenuePerAvailableRoom: 900 / 310,
    });
    expect(result.bookingSources).toEqual([{ source: "direct", count: 4 }]);
    expect(prisma.booking.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: expect.objectContaining({ resortId: "resort-a" }) }),
    );
    expect(prisma.bookingItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ resortId: "resort-a" }) }),
    );
  });

  it("omits financial and personally identifying booking data when the role lacks access", async () => {
    const result = await service.dashboard("resort-a", false, false);

    expect(result.metrics.monthlyRevenue).toBeNull();
    expect(result.metrics.outstandingPayments).toBeNull();
    expect(result.recentBookings).toEqual([]);
    expect(result.upcomingArrivals).toEqual([]);
    expect(result.upcomingDepartures).toEqual([]);
    expect(prisma.payment.findMany).not.toHaveBeenCalled();
    expect(prisma.booking.findMany).not.toHaveBeenCalled();
  });

  it("rejects unsupported reservation statuses before attempting a write", async () => {
    await expect(
      service.updateBookingStatus("resort-a", "booking-id", "user-id", "payment_refunded"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
