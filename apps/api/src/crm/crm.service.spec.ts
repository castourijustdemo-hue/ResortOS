import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import { GuestIdentityService } from "./guest-identity.service";
import { CrmService } from "./crm.service";

describe("CrmService guest profile", () => {
  let service: CrmService;
  const prisma = {
    guest: { findFirst: jest.fn(), findMany: jest.fn() },
    guestIdentity: { findMany: jest.fn() },
    payment: { findMany: jest.fn() },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CrmService(prisma as unknown as PrismaService, new GuestIdentityService());
  });

  it("returns booking and net payment history only for the requested resort profile", async () => {
    prisma.guest.findFirst.mockResolvedValue({
      id: "guest-a",
      resortId: "resort-a",
      _count: { bookings: 2 },
      bookings: [{ id: "booking-a" }],
    });
    prisma.payment.findMany.mockResolvedValue([
      {
        amount: new Prisma.Decimal("500"),
        booking: { guestId: "guest-a" },
        refunds: [{ amount: new Prisma.Decimal("125") }],
      },
    ]);

    const result = await service.guest("resort-a", "guest-a");

    expect(prisma.guest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "guest-a", resortId: "resort-a", deletedAt: null, status: { not: "merged" } },
      }),
    );
    expect(result.totalSpending).toBe(375);
    expect(result.bookingCount).toBe(2);
  });

  it("does not return a guest profile owned by another resort", async () => {
    prisma.guest.findFirst.mockResolvedValue(null);

    await expect(service.guest("resort-a", "guest-from-b")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.payment.findMany).not.toHaveBeenCalled();
  });

  it("omits financial values when the caller lacks financial permission", async () => {
    prisma.guest.findFirst.mockResolvedValue({
      id: "guest-a",
      _count: { bookings: 1 },
      bookings: [{ id: "booking-a", total: new Prisma.Decimal("200") }],
      notifications: [],
    });

    const result = await service.guest("resort-a", "guest-a", false);

    expect(result.totalSpending).toBeNull();
    expect(result.bookings[0].total).toBeNull();
    expect(prisma.payment.findMany).not.toHaveBeenCalled();
  });

  it("neutralizes spreadsheet formulas in guest CSV exports", async () => {
    prisma.guest.findMany.mockResolvedValue([
      {
        id: "guest-a",
        firstName: "=HYPERLINK(\"https://example.test\")",
        lastName: "Guest",
        email: "\t=1+1",
        phone: null,
        country: null,
        preferredLanguage: null,
        guestType: "individual",
        isVip: false,
        preference: { marketingConsent: false },
        _count: { bookings: 0 },
      },
    ]);
    prisma.payment.findMany.mockResolvedValue([]);

    const result = await service.exportGuests("resort-a", false);

    expect(result).toContain('"\'=HYPERLINK(""https://example.test"")"');
    expect(result).toContain('"\'\t=1+1"');
  });

  it("detects duplicate primary contact details within the resort", async () => {
    prisma.guest.findMany.mockResolvedValue([
      {
        id: "guest-a",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "Ada@example.com",
        phone: null,
        phoneNormalized: null,
      },
      {
        id: "guest-b",
        firstName: "Ada",
        lastName: "Byron",
        email: "ada@example.com",
        phone: null,
        phoneNormalized: null,
      },
    ]);
    prisma.guestIdentity.findMany.mockResolvedValue([]);

    const result = await service.duplicateCandidates("resort-a");

    expect(result).toHaveLength(1);
    expect(result[0].kind).toBe("email");
    expect(result[0].guests.map((guest) => guest.id)).toEqual(["guest-a", "guest-b"]);
    expect(prisma.guest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId: "resort-a", status: "active", deletedAt: null },
      }),
    );
  });
});
