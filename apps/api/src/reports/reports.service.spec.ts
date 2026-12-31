import { ForbiddenException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { PrismaService } from "../common/database/prisma.service";
import { ReportsService } from "./reports.service";

describe("ReportsService", () => {
  const roomTypeId = "00000000-0000-4000-8000-000000000001";
  const resort = {
    id: "resort-a",
    name: "Test Resort",
    timezone: "UTC",
    currency: "USD",
  };
  let service: ReportsService;
  let prisma: {
    resort: { findFirst: jest.Mock };
    roomType: { findMany: jest.Mock };
    oTAConnection: { findMany: jest.Mock };
    booking: { findMany: jest.Mock; groupBy: jest.Mock };
    bookingItem: { findMany: jest.Mock };
    payment: { findMany: jest.Mock };
    refund: { findMany: jest.Mock };
    oTACommission: { findMany: jest.Mock };
    roomInventory: { findMany: jest.Mock };
    enquiry: { findMany: jest.Mock };
    guest: { findMany: jest.Mock };
    housekeepingTask: { findMany: jest.Mock };
    maintenanceTask: { findMany: jest.Mock };
    serviceRequest: { findMany: jest.Mock };
    campaign: { findMany: jest.Mock };
    oTAReservation: { findMany: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      resort: { findFirst: jest.fn().mockResolvedValue(resort) },
      roomType: { findMany: jest.fn().mockResolvedValue([]) },
      oTAConnection: { findMany: jest.fn().mockResolvedValue([]) },
      booking: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      bookingItem: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      refund: { findMany: jest.fn().mockResolvedValue([]) },
      oTACommission: { findMany: jest.fn().mockResolvedValue([]) },
      roomInventory: {
        findMany: jest.fn().mockResolvedValue([
          {
            roomTypeId,
            date: new Date("2026-06-01T00:00:00.000Z"),
            totalCount: 10,
            availableCount: 5,
            soldCount: 4,
            blockedCount: 1,
          },
        ]),
      },
      enquiry: { findMany: jest.fn().mockResolvedValue([]) },
      guest: { findMany: jest.fn().mockResolvedValue([]) },
      housekeepingTask: { findMany: jest.fn().mockResolvedValue([]) },
      maintenanceTask: { findMany: jest.fn().mockResolvedValue([]) },
      serviceRequest: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: { findMany: jest.fn().mockResolvedValue([]) },
      oTAReservation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [ReportsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(ReportsService);
  });

  it("scopes inventory and booking queries to the authenticated resort", async () => {
    const result = await service.build(
      "resort-a",
      { from: "2026-06-01", to: "2026-06-01" },
      { finance: false, staffNames: false },
    );

    expect(result.occupancy.daily).toEqual([
      {
        date: "2026-06-01",
        totalRooms: 10,
        soldRooms: 4,
        availableRooms: 5,
        blockedRooms: 1,
        occupancyRate: 44.44,
        inventoryTracked: true,
      },
    ]);
    expect(result.financial).toBeNull();
    expect(prisma.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ resortId: "resort-a" }),
      }),
    );
    expect(prisma.roomInventory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ resortId: "resort-a" }),
      }),
    );
  });

  it("rejects a requested resort outside the authenticated tenant", async () => {
    await expect(
      service.build(
        "resort-a",
        { resortId: "resort-b", from: "2026-06-01", to: "2026-06-01" },
        { finance: true, staffNames: true },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.resort.findFirst).not.toHaveBeenCalled();
  });

  it("reconciles report totals to the filtered source transactions", async () => {
    const createdAt = new Date("2026-06-01T10:00:00.000Z");
    const stayStart = new Date("2026-06-02T00:00:00.000Z");
    const stayEnd = new Date("2026-06-05T00:00:00.000Z");
    const items = [{ roomTypeId, subtotal: "300.00", tax: "0.00" }];
    prisma.roomType.findMany.mockResolvedValue([{ id: roomTypeId, name: "Ocean Suite" }]);
    prisma.booking.groupBy
      .mockResolvedValueOnce([{ source: "direct" }])
      .mockResolvedValueOnce([{ guestId: "guest-a", _count: { _all: 2 } }]);
    prisma.booking.findMany.mockResolvedValue([
      {
        id: "booking-a",
        status: "checked_out",
        source: "direct",
        currency: "USD",
        total: "300.00",
        createdAt,
        checkIn: stayStart,
        checkOut: stayEnd,
        guestId: "guest-a",
        items,
        payments: [
          {
            status: "succeeded",
            amount: "100.00",
            currency: "USD",
            refunds: [{ status: "completed", amount: "20.00", currency: "USD" }],
          },
        ],
      },
    ]);
    prisma.bookingItem.findMany.mockResolvedValue([
      {
        subtotal: "300.00",
        checkIn: stayStart,
        checkOut: stayEnd,
        roomTypeId,
        roomType: { name: "Ocean Suite" },
        booking: { currency: "USD", source: "direct" },
      },
    ]);
    prisma.payment.findMany.mockResolvedValue([
      {
        status: "succeeded",
        amount: "100.00",
        currency: "USD",
        paidAt: new Date("2026-06-02T12:00:00.000Z"),
        booking: { source: "direct", items },
      },
    ]);
    prisma.refund.findMany.mockResolvedValue([
      {
        status: "completed",
        amount: "20.00",
        currency: "USD",
        processedAt: new Date("2026-06-04T12:00:00.000Z"),
        booking: { source: "direct", items },
      },
    ]);
    prisma.oTACommission.findMany.mockResolvedValue([
      {
        status: "pending",
        amount: "15.00",
        currency: "USD",
        createdAt: new Date("2026-06-04T12:00:00.000Z"),
        connection: { channel: { code: "agoda", name: "Agoda" } },
        booking: { source: "direct", items },
      },
    ]);
    prisma.enquiry.findMany.mockResolvedValue([
      {
        guestId: "guest-a",
        source: "website",
        status: "new",
        createdAt: new Date("2026-06-01T09:00:00.000Z"),
      },
    ]);

    const result = await service.build(
      "resort-a",
      { from: "2026-06-01", to: "2026-06-30", roomTypeId },
      { finance: true, staffNames: false },
    );

    expect(result.financial?.totals).toEqual({
      currency: "USD",
      grossBookingValue: 300,
      collectedPayments: 100,
      outstandingBalances: 220,
      refunds: 20,
      channelCommissions: 15,
      recognizedRevenue: 300,
      netRevenue: 265,
    });
    expect(result.financial?.daily).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: "2026-06-02", recognizedRevenue: 100 }),
      ]),
    );
    expect(result.marketing.enquiryConversion).toMatchObject({
      guestLinkedEnquiries: 1,
      convertedGuests: 1,
      rate: 100,
    });
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resortId: "resort-a",
          booking: expect.objectContaining({
            resortId: "resort-a",
            items: { some: { roomTypeId } },
          }),
        }),
      }),
    );
  });
});
