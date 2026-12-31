import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import { GuestIdentityService } from "../crm/guest-identity.service";
import { PlatformService } from "../platform/platform.service";
import { BookingService } from "./booking.service";

describe("BookingService availability and pricing", () => {
  const resortId = "resort-a";
  const roomTypeId = "00000000-0000-4000-8000-000000000001";
  const ratePlanId = "00000000-0000-4000-8000-000000000002";
  const fixedNow = new Date("2026-03-15T12:00:00.000Z");
  let service: BookingService;
  let prisma: {
    $transaction: jest.Mock;
    resort: { findFirst: jest.Mock };
    inventoryHold: { findMany: jest.Mock; findUnique: jest.Mock };
    inventoryHoldDay: { findMany: jest.Mock };
    roomType: { findMany: jest.Mock };
    roomInventory: { findMany: jest.Mock };
    bookingItem: { findMany: jest.Mock };
    bookingSettings: { findUnique: jest.Mock };
    service: { findMany: jest.Mock };
  };

  const roomType = () => ({
    id: roomTypeId,
    name: "Garden Room",
    code: "GARDEN",
    description: "A private garden view.",
    imageUrl: null,
    baseOccupancy: 2,
    maxOccupancy: 3,
    bedConfiguration: "King",
    status: "active",
    archivedAt: null,
    deletedAt: null,
    amenities: [],
    _count: { rooms: 3 },
    ratePlans: [
      {
        id: ratePlanId,
        name: "Flexible",
        code: "FLEX",
        currency: "USD",
        baseAmount: new Prisma.Decimal("100.00"),
        weekdayAmount: new Prisma.Decimal("120.00"),
        weekendAmount: new Prisma.Decimal("150.00"),
        extraAdultAmount: new Prisma.Decimal("20.00"),
        childAmount: new Prisma.Decimal("15.00"),
        extraBedAmount: new Prisma.Decimal("25.00"),
        childPricing: [
          { maxAge: 5, amount: 10 },
          { maxAge: 12, amount: 20 },
        ],
        mealPlan: "breakfast",
        packageDetails: {},
        cancellationPolicy: "Cancel at least 48 hours before arrival.",
        seasonalRates: [
          {
            startDate: new Date("2026-03-21T00:00:00.000Z"),
            endDate: new Date("2026-03-22T00:00:00.000Z"),
            amount: new Prisma.Decimal("200.00"),
          },
        ],
      },
    ],
  });

  const query = (rooms = 2) => ({
    resort: "garden-resort",
    checkIn: "2026-03-20",
    checkOut: "2026-03-21",
    adults: "2",
    children: "0",
    rooms: String(rooms),
  });

  beforeEach(async () => {
    jest.useFakeTimers().setSystemTime(fixedNow);
    prisma = {
      $transaction: jest.fn(),
      resort: {
        findFirst: jest.fn().mockResolvedValue({
          id: resortId,
          name: "Garden Resort",
          slug: "garden-resort",
          timezone: "UTC",
          currency: "USD",
          status: "active",
          deletedAt: null,
        }),
      },
      inventoryHold: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      inventoryHoldDay: { findMany: jest.fn().mockResolvedValue([]) },
      roomType: { findMany: jest.fn().mockResolvedValue([roomType()]) },
      roomInventory: { findMany: jest.fn().mockResolvedValue([]) },
      bookingItem: { findMany: jest.fn().mockResolvedValue([]) },
      bookingSettings: {
        findUnique: jest.fn().mockResolvedValue({
          taxRate: new Prisma.Decimal("10.00"),
          taxInclusive: false,
          holdMinutes: 15,
          childrenRequireAges: true,
          weekendDays: [5, 6],
          cancellationPolicy: "Contact the resort.",
        }),
      },
      service: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        BookingService,
        { provide: PrismaService, useValue: prisma },
        { provide: GuestIdentityService, useValue: { upsert: jest.fn() } },
        { provide: PlatformService, useValue: { assertModuleEntitled: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(BookingService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ["fully available", [], [], 3],
    [
      "partially available after overlapping bookings and a hold",
      [
        {
          checkIn: new Date("2026-03-20T00:00:00.000Z"),
          checkOut: new Date("2026-03-22T00:00:00.000Z"),
          quantity: 1,
        },
      ],
      [{ date: new Date("2026-03-20T00:00:00.000Z"), quantity: 1 }],
      1,
    ],
    [
      "unavailable after overlapping bookings consume capacity",
      [
        {
          checkIn: new Date("2026-03-20T00:00:00.000Z"),
          checkOut: new Date("2026-03-22T00:00:00.000Z"),
          quantity: 3,
        },
      ],
      [],
      0,
    ],
  ])("returns %s room counts", async (_scenario, bookings, holds, expectedAvailable) => {
    prisma.bookingItem.findMany.mockResolvedValue(bookings);
    prisma.inventoryHoldDay.findMany.mockResolvedValue(holds);

    const result = await service.availability(query(), undefined);

    if (expectedAvailable === 0) {
      expect(result.roomTypes).toEqual([]);
    } else {
      expect(result.roomTypes[0].availableRooms).toBe(expectedAvailable);
      expect(result.roomTypes[0].requestedRooms).toBe(2);
    }
  });

  it("uses date-specific seasonal and weekend prices, age bands and server tax", async () => {
    const result = await service.quote({
      resort: "garden-resort",
      checkIn: "2026-03-20",
      checkOut: "2026-03-23",
      adults: 2,
      children: 1,
      childAges: [5],
      selections: [{ roomTypeId, ratePlanId, quantity: 1 }],
    });

    expect(result).toMatchObject({
      subtotal: 500,
      tax: 50,
      total: 550,
      lines: [
        {
          nightlyRates: [
            { date: "2026-03-20", amount: 160 },
            { date: "2026-03-21", amount: 210 },
            { date: "2026-03-22", amount: 130 },
          ],
        },
      ],
    });
  });

  it("rejects a hold when existing overlapping holds consume room capacity", async () => {
    const tx = {
      resort: {
        findFirst: jest.fn().mockResolvedValue({
          id: resortId,
          name: "Garden Resort",
          slug: "garden-resort",
          timezone: "UTC",
          currency: "USD",
        }),
      },
      bookingSettings: { findUnique: prisma.bookingSettings.findUnique },
      roomType: { findMany: jest.fn().mockResolvedValue([roomType()]) },
      inventoryHold: {
        create: jest.fn().mockResolvedValue({ id: "new-hold", status: "active" }),
      },
      room: { count: jest.fn().mockResolvedValue(3) },
      roomInventory: {
        createMany: jest.fn(),
        update: jest.fn(),
      },
      bookingItem: { aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 0 } }) },
      inventoryHoldDay: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 3 } }),
        create: jest.fn(),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ total_count: 3, blocked_count: 0, status: "open" }]),
    };
    prisma.$transaction.mockImplementation((operation) => operation(tx));

    await expect(
      service.createHold(
        {
          resort: "garden-resort",
          checkIn: "2026-03-20",
          checkOut: "2026-03-21",
          adults: 2,
          children: 0,
          selections: [{ roomTypeId, ratePlanId, quantity: 1 }],
        },
        undefined,
        "hold-capacity",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.roomInventory.update).not.toHaveBeenCalled();
    expect(tx.inventoryHoldDay.create).not.toHaveBeenCalled();
  });

  it("requires child ages and rejects a room category outside the resolved resort", async () => {
    await expect(
      service.quote({
        resort: "garden-resort",
        checkIn: "2026-03-20",
        checkOut: "2026-03-21",
        adults: 2,
        children: 1,
        selections: [{ roomTypeId, ratePlanId, quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.roomType.findMany.mockResolvedValueOnce([]);
    await expect(
      service.quote({
        resort: "garden-resort",
        checkIn: "2026-03-20",
        checkOut: "2026-03-21",
        adults: 2,
        children: 0,
        selections: [
          {
            roomTypeId: "00000000-0000-4000-8000-000000000003",
            ratePlanId,
            quantity: 1,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
