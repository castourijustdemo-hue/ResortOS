import { randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";
import { CommunicationsService } from "../communications/communications.service";
import { createGuestPortalToken, hashGuestPortalToken } from "./guest-portal-token";
import { GuestPortalService } from "./guest-portal.service";

const describeWithDatabase =
  process.env.RUN_GUEST_PORTAL_DB_TESTS === "true" ? describe : describe.skip;

describeWithDatabase("GuestPortalService PostgreSQL end-to-end", () => {
  const prisma = new PrismaService();
  const resortId = randomUUID();
  const guestId = randomUUID();
  const bookingId = randomUUID();
  const slug = `guest-portal-${resortId}`;
  const token = createGuestPortalToken();
  let service: GuestPortalService;

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.resort.create({
      data: { id: resortId, name: "Guest portal test", slug },
    });
    await prisma.guest.create({
      data: {
        id: guestId,
        resortId,
        firstName: "Portal",
        lastName: "Guest",
        email: `portal-${resortId}@example.test`,
      },
    });
    await prisma.booking.create({
      data: {
        id: bookingId,
        resortId,
        guestId,
        reference: `GP-${resortId.slice(0, 8)}`,
        status: "confirmed",
        paymentStatus: "pending",
        source: "direct",
        currency: "USD",
        subtotal: 250,
        discount: 0,
        tax: 0,
        total: 250,
        adults: 2,
        children: 0,
        checkIn: new Date("2030-01-02T00:00:00.000Z"),
        checkOut: new Date("2030-01-04T00:00:00.000Z"),
        portalAccessTokenHash: hashGuestPortalToken(token),
        portalAccessTokenExpiresAt: new Date("2030-02-04T23:59:59.999Z"),
        bookingGuests: {
          create: {
            resortId,
            guestId,
            firstName: "Portal",
            lastName: "Guest",
            email: `portal-${resortId}@example.test`,
          },
        },
      },
    });
    service = new GuestPortalService(
      prisma,
      {
        enqueueGuestRequestAlerts: jest.fn().mockResolvedValue(0),
      } as unknown as CommunicationsService,
      {
        assertModuleEntitled: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
  });

  afterAll(async () => {
    await prisma.serviceRequest.deleteMany({ where: { resortId } });
    await prisma.booking.deleteMany({ where: { id: bookingId } });
    await prisma.guest.deleteMany({ where: { id: guestId } });
    await prisma.resort.deleteMany({ where: { id: resortId } });
    await prisma.$disconnect();
  });

  it("retrieves only the booking bound to a private token and rejects unrelated tokens", async () => {
    const data = await service.stay(`Bearer ${token}`);

    expect(data.booking.reference).toContain("GP-");
    expect(data.booking.balanceDue).toBe(250);
    await expect(service.stay(`Bearer ${randomBytes(32).toString("base64url")}`)).rejects.toThrow(
      "This guest access link is invalid or expired",
    );
  });

  it("saves service requests and pre-arrival guest details for the authorized stay", async () => {
    const request = await service.createRequest(
      `Bearer ${token}`,
      { type: "housekeeping", item: "Extra towels", quantity: "2" },
      "housekeeping-key",
    );
    await service.updateRegistration(`Bearer ${token}`, {
      firstName: "Updated",
      lastName: "Guest",
      email: `updated-${resortId}@example.test`,
      phone: "+15551234567",
      country: "CA",
      preferredLanguage: "fr",
    });

    const [savedRequest, savedGuest, savedBookingGuest] = await Promise.all([
      prisma.serviceRequest.findUniqueOrThrow({ where: { id: request.id } }),
      prisma.guest.findUniqueOrThrow({ where: { id: guestId } }),
      prisma.bookingGuest.findFirstOrThrow({ where: { resortId, bookingId, guestId } }),
    ]);
    expect(savedRequest.details).toEqual({ item: "Extra towels", quantity: "2" });
    expect(savedGuest.firstName).toBe("Updated");
    expect(savedGuest.preferredLanguage).toBe("fr");
    expect(savedBookingGuest.firstName).toBe("Updated");
  });

  it("rejects links after expiry", async () => {
    await prisma.booking.update({
      where: { id: bookingId },
      data: { portalAccessTokenExpiresAt: new Date(Date.now() - 60_000) },
    });
    await expect(service.stay(`Bearer ${token}`)).rejects.toThrow(
      "This guest access link is invalid or expired",
    );
  });
});
