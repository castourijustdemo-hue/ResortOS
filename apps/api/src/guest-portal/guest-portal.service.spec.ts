import { BadRequestException, ConflictException, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../common/database/prisma.service";
import { CommunicationsService } from "../communications/communications.service";
import { hashGuestPortalToken } from "./guest-portal-token";
import { GuestPortalService } from "./guest-portal.service";

describe("GuestPortalService", () => {
  const token = "this-is-a-test-access-token-with-sufficient-length";
  const booking = {
    id: "booking-a",
    resortId: "resort-a",
    guestId: "guest-a",
    reference: "CR-TEST",
    status: "confirmed",
    paymentStatus: "pending",
    currency: "USD",
    total: 250,
    checkIn: new Date("2030-01-02T00:00:00.000Z"),
    checkOut: new Date("2030-01-04T00:00:00.000Z"),
    adults: 2,
    children: 0,
    guest: {
      firstName: "Ari",
      lastName: "Guest",
      email: "ari@example.test",
      phone: "+15551234567",
      country: "US",
      preferredLanguage: "en",
    },
    bookingGuests: [],
    items: [
      { quantity: 1, checkIn: new Date(), checkOut: new Date(), roomType: { name: "Suite" } },
    ],
    resort: { name: "Test Resort", timezone: "UTC", currency: "USD" },
  };
  const tx = {
    guest: { update: jest.fn() },
    bookingGuest: { updateMany: jest.fn() },
    serviceRequest: { create: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = {
    booking: { findFirst: jest.fn() },
    payment: { findMany: jest.fn() },
    serviceRequest: { findMany: jest.fn(), findFirst: jest.fn() },
    websitePage: { findMany: jest.fn() },
    websiteSettings: { findUnique: jest.fn() },
    review: { findFirst: jest.fn(), create: jest.fn() },
    enquiry: { findMany: jest.fn() },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };
  const communications = { enqueueGuestRequestAlerts: jest.fn().mockResolvedValue(0) };
  let service: GuestPortalService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.booking.findFirst.mockResolvedValue(booking);
    prisma.payment.findMany.mockResolvedValue([]);
    prisma.serviceRequest.findMany.mockResolvedValue([]);
    prisma.websitePage.findMany.mockResolvedValue([]);
    prisma.websiteSettings.findUnique.mockResolvedValue(null);
    prisma.review.findFirst.mockResolvedValue(null);
    prisma.serviceRequest.findFirst.mockResolvedValue(null);
    tx.serviceRequest.create.mockResolvedValue({
      id: "request-a",
      requestType: "airport_transfer",
      details: { arrivalTime: "2030-01-02T15:00" },
      status: "requested",
      requestedAt: new Date(),
    });
    tx.auditLog.create.mockResolvedValue({});
    service = new GuestPortalService(
      prisma as unknown as PrismaService,
      communications as unknown as CommunicationsService,
      { assertModuleEntitled: jest.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it("hashes the bearer token and scopes the stay lookup to an active booking and resort", async () => {
    const result = await service.stay(`Bearer ${token}`);

    expect(prisma.booking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          portalAccessTokenHash: hashGuestPortalToken(token),
          portalAccessTokenExpiresAt: { gt: expect.any(Date) },
          deletedAt: null,
          resort: { status: "active", deletedAt: null },
        }),
      }),
    );
    expect(result.booking.reference).toBe("CR-TEST");
    expect(result.booking.balanceDue).toBe(250);
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it("rejects missing and invalid bearer links without returning booking data", async () => {
    await expect(service.stay(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    prisma.booking.findFirst.mockResolvedValue(null);
    await expect(service.stay(`Bearer ${token}`)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("updates guest registration and the booking's primary guest row transactionally", async () => {
    await service.updateRegistration(`Bearer ${token}`, {
      firstName: "Ariane",
      lastName: "Guest",
      email: "ariane@example.test",
      phone: "+15550000000",
      country: "CA",
      preferredLanguage: "fr",
    });

    expect(tx.guest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "guest-a" },
        data: expect.objectContaining({ firstName: "Ariane", preferredLanguage: "fr" }),
      }),
    );
    expect(tx.bookingGuest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId: "resort-a", bookingId: "booking-a", guestId: "guest-a" },
      }),
    );
  });

  it("persists an idempotent guest service request scoped to the authorized booking", async () => {
    const result = await service.createRequest(
      `Bearer ${token}`,
      {
        type: "airport_transfer",
        flightNumber: "AB123",
        arrivalTime: "2030-01-02T15:00",
        passengers: "2",
      },
      "request-key-1",
    );

    expect(tx.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-a",
          bookingId: "booking-a",
          guestId: "guest-a",
          requestType: "airport_transfer",
          idempotencyKey: "request-key-1",
          details: {
            flightNumber: "AB123",
            arrivalTime: "2030-01-02T15:00",
            passengers: "2",
          },
        }),
      }),
    );
    expect(result.id).toBe("request-a");
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it("validates service requirements and prevents idempotency-key reuse with another payload", async () => {
    await expect(
      service.createRequest(
        `Bearer ${token}`,
        { type: "airport_transfer", passengers: "2" },
        "request-key-2",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.serviceRequest.findFirst.mockResolvedValue({
      id: "request-existing",
      requestType: "housekeeping",
      details: { item: "Towels", quantity: "1" },
      status: "requested",
      requestedAt: new Date(),
    });
    await expect(
      service.createRequest(
        `Bearer ${token}`,
        { type: "housekeeping", item: "Pillows" },
        "request-key-3",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.serviceRequest.create).not.toHaveBeenCalled();
  });

  it("records staff-visible reception and complaint requests and guest feedback", async () => {
    prisma.review.create.mockResolvedValue({ id: "review-a", rating: 5 });
    await service.createRequest(
      `Bearer ${token}`,
      { type: "reception", subject: "Airport pickup", message: "Please call me." },
      "reception-key",
    );
    expect(tx.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-a",
          bookingId: "booking-a",
          requestType: "reception",
          idempotencyKey: "reception-key",
          details: { subject: "Airport pickup", message: "Please call me." },
        }),
      }),
    );
    await service.createRequest(
      `Bearer ${token}`,
      { type: "complaint", subject: "Noise", message: "There was noise overnight." },
      "complaint-key",
    );
    expect(tx.serviceRequest.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          requestType: "complaint",
          idempotencyKey: "complaint-key",
          details: { subject: "Noise", message: "There was noise overnight." },
        }),
      }),
    );
    await service.submitFeedback(`Bearer ${token}`, { rating: 5, comment: "Wonderful stay" });

    expect(prisma.review.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ resortId: "resort-a", bookingId: "booking-a", rating: 5 }),
      }),
    );
  });
});
