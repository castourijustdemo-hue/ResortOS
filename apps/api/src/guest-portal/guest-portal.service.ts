import {
  BadRequestException,
  ConflictException,
  Logger,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import { CommunicationsService } from "../communications/communications.service";
import { PlatformService } from "../platform/platform.service";
import { hashGuestPortalToken } from "./guest-portal-token";

const PAID_STATUSES = ["paid", "succeeded", "captured", "completed"];
const REFUNDED_STATUSES = ["succeeded", "completed"];
const REQUEST_TYPES = [
  "early_checkin",
  "late_checkout",
  "airport_transfer",
  "housekeeping",
  "room_service",
  "additional_amenities",
  "activity_reservation",
  "reception",
  "complaint",
  "checkout",
] as const;
type PortalRequestType = (typeof REQUEST_TYPES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function text(value: unknown, label: string, maximum = 500): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${label} is required and must be at most ${maximum} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maximum = 500): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > maximum) {
    throw new BadRequestException(`${label} must be at most ${maximum} characters`);
  }
  return value.trim() || undefined;
}

function requestType(value: unknown): PortalRequestType {
  if (typeof value !== "string" || !REQUEST_TYPES.includes(value as PortalRequestType)) {
    throw new BadRequestException("Choose a supported guest service");
  }
  return value as PortalRequestType;
}

@Injectable()
export class GuestPortalService {
  private readonly logger = new Logger(GuestPortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly communications: CommunicationsService,
    private readonly platform: PlatformService,
  ) {}

  async stay(authorization: string | undefined, locale?: string) {
    const booking = await this.findBooking(authorization);
    await this.platform.assertModuleEntitled(booking.resortId, "guest_portal");
    const [payments, requests, resortPages, settings, feedback, enquiries] = await Promise.all([
      this.prisma.payment.findMany({
        where: { resortId: booking.resortId, bookingId: booking.id, archivedAt: null },
        select: {
          status: true,
          amount: true,
          currency: true,
          paidAt: true,
          refunds: {
            where: { status: { in: REFUNDED_STATUSES } },
            select: { amount: true },
          },
        },
      }),
      this.prisma.serviceRequest.findMany({
        where: { resortId: booking.resortId, bookingId: booking.id },
        orderBy: { requestedAt: "desc" },
        select: {
          id: true,
          requestType: true,
          status: true,
          details: true,
          requestedAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.websitePage.findMany({
        where: {
          resortId: booking.resortId,
          status: "published",
          deletedAt: null,
          type: { in: ["facility", "activity"] },
          ...(locale ? { locale } : {}),
        },
        orderBy: [{ type: "asc" }, { title: "asc" }],
        select: { type: true, title: true, excerpt: true, content: true, heroImage: true },
      }),
      this.prisma.websiteSettings.findUnique({
        where: { resortId: booking.resortId },
        select: { locale: true, supportedLocales: true, branding: true },
      }),
      this.prisma.review.findFirst({
        where: { resortId: booking.resortId, bookingId: booking.id, guestId: booking.guestId },
        select: { id: true },
      }),
      this.prisma.enquiry.findMany({
        where: {
          resortId: booking.resortId,
          guestId: booking.guestId,
          source: "guest_portal",
        },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, subject: true, message: true, status: true, createdAt: true },
      }),
    ]);

    const paidAmount = payments
      .filter((payment) => PAID_STATUSES.includes(payment.status))
      .reduce(
        (total, payment) =>
          total +
          Number(payment.amount) -
          payment.refunds.reduce((refunded, refund) => refunded + Number(refund.amount), 0),
        0,
      );
    const balanceDue = Math.max(0, Number(booking.total) - Math.max(0, paidAmount));

    return {
      resort: {
        name: booking.resort.name,
        timezone: booking.resort.timezone,
        currency: booking.resort.currency,
        locale: settings?.locale ?? "en",
        supportedLocales: settings?.supportedLocales ?? ["en"],
        branding: settings?.branding ?? {},
      },
      booking: {
        id: booking.id,
        reference: booking.reference,
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        currency: booking.currency,
        total: Number(booking.total),
        balanceDue,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        adults: booking.adults,
        children: booking.children,
        guest: {
          firstName: booking.guest.firstName,
          lastName: booking.guest.lastName,
          email: booking.guest.email,
          phone: booking.guest.phone,
          country: booking.guest.country,
          preferredLanguage: booking.guest.preferredLanguage,
        },
        guests: booking.bookingGuests.map((guest) => ({
          firstName: guest.firstName,
          lastName: guest.lastName,
          email: guest.email,
          phone: guest.phone,
        })),
        rooms: booking.items.map((item) => ({
          name: item.roomType.name,
          quantity: item.quantity,
          checkIn: item.checkIn,
          checkOut: item.checkOut,
        })),
      },
      requests,
      enquiries,
      facilities: resortPages.filter((page) => page.type === "facility"),
      activities: resortPages.filter((page) => page.type === "activity"),
      payments: payments.map((payment) => ({
        status: payment.status,
        amount: Number(payment.amount),
        currency: payment.currency,
        paidAt: payment.paidAt,
      })),
      feedbackSubmitted: Boolean(feedback),
    };
  }

  async updateRegistration(authorization: string | undefined, input: unknown) {
    const booking = await this.findBooking(authorization);
    await this.platform.assertModuleEntitled(booking.resortId, "guest_portal");
    if (!isRecord(input)) throw new BadRequestException("Registration details must be an object");
    const firstName = text(input.firstName, "First name", 100);
    const lastName = text(input.lastName, "Last name", 100);
    const email = optionalText(input.email, "Email", 254)?.toLowerCase() ?? null;
    const phone = optionalText(input.phone, "Phone", 40) ?? null;
    const country = optionalText(input.country, "Country", 100) ?? null;
    const preferredLanguage =
      optionalText(input.preferredLanguage, "Preferred language", 20) ?? null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException("Enter a valid email address");
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.guest.update({
          where: { id: booking.guestId },
          data: { firstName, lastName, email, phone, country, preferredLanguage },
        });
        await tx.bookingGuest.updateMany({
          where: {
            resortId: booking.resortId,
            bookingId: booking.id,
            guestId: booking.guestId,
          },
          data: { firstName, lastName, email, phone },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("This email is already used by another resort guest");
      }
      throw error;
    }
    return { updated: true };
  }

  async createRequest(
    authorization: string | undefined,
    input: unknown,
    idempotencyKey: string | undefined,
  ) {
    const booking = await this.findBooking(authorization);
    await this.platform.assertModuleEntitled(booking.resortId, "guest_portal");
    if (!isRecord(input)) throw new BadRequestException("Request details must be an object");
    const type = requestType(input.type);
    const key = text(idempotencyKey, "Idempotency-Key", 120);
    const details = this.requestDetails(type, input);
    const existing = await this.prisma.serviceRequest.findFirst({
      where: { resortId: booking.resortId, bookingId: booking.id, idempotencyKey: key },
      select: { id: true, requestType: true, details: true, status: true, requestedAt: true },
    });
    if (existing) {
      if (
        existing.requestType !== type ||
        JSON.stringify(existing.details) !== JSON.stringify(details)
      ) {
        throw new ConflictException("Idempotency-Key was already used for a different request");
      }
      await this.queueStaffAlerts(existing.id);
      return existing;
    }

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const request = await tx.serviceRequest.create({
          data: {
            resortId: booking.resortId,
            bookingId: booking.id,
            guestId: booking.guestId,
            requestType: type,
            idempotencyKey: key,
            details: details as Prisma.InputJsonObject,
            unitPrice: new Prisma.Decimal(0),
            total: new Prisma.Decimal(0),
            currency: booking.currency,
            status: "requested",
          },
          select: {
            id: true,
            requestType: true,
            details: true,
            status: true,
            requestedAt: true,
          },
        });
        await tx.auditLog.create({
          data: {
            resortId: booking.resortId,
            action: "guest_portal.service_request.created",
            entityType: "service_request",
            entityId: request.id,
            afterData: { bookingReference: booking.reference, requestType: type },
          },
        });
        return request;
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
        throw error;
      }
      const concurrent = await this.prisma.serviceRequest.findFirst({
        where: { resortId: booking.resortId, bookingId: booking.id, idempotencyKey: key },
        select: { id: true, requestType: true, details: true, status: true, requestedAt: true },
      });
      if (!concurrent) throw error;
      if (
        concurrent.requestType !== type ||
        JSON.stringify(concurrent.details) !== JSON.stringify(details)
      ) {
        throw new ConflictException("Idempotency-Key was already used for a different request");
      }
      created = concurrent;
    }
    await this.queueStaffAlerts(created.id);
    return created;
  }

  private async queueStaffAlerts(requestId: string): Promise<void> {
    if (process.env.GUEST_REQUEST_ALERTS_ENABLED !== "true") return;
    try {
      await this.communications.enqueueGuestRequestAlerts(requestId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown alert queue error";
      this.logger.error(
        `Guest request ${requestId} was saved, but staff alerts could not be queued: ${reason}`,
      );
    }
  }

  async submitFeedback(authorization: string | undefined, input: unknown) {
    const booking = await this.findBooking(authorization);
    await this.platform.assertModuleEntitled(booking.resortId, "guest_portal");
    if (!isRecord(input)) throw new BadRequestException("Feedback must be an object");
    const rating = Number(input.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException("Rating must be a whole number from 1 to 5");
    }
    const comment = optionalText(input.comment, "Feedback", 2000) ?? null;
    const existing = await this.prisma.review.findFirst({
      where: { resortId: booking.resortId, bookingId: booking.id, guestId: booking.guestId },
      select: { id: true },
    });
    if (existing) throw new ConflictException("Feedback has already been submitted for this stay");
    return this.prisma.review.create({
      data: {
        resortId: booking.resortId,
        bookingId: booking.id,
        guestId: booking.guestId,
        rating,
        comment,
        status: "pending",
      },
      select: { id: true, rating: true, comment: true, status: true, createdAt: true },
    });
  }

  private requestDetails(type: PortalRequestType, input: Record<string, unknown>) {
    const details: Record<string, string> = {};
    const message = optionalText(
      input.message,
      "Message",
      type === "reception" || type === "complaint" || type === "checkout" ? 2000 : 1000,
    );
    if (message) details.message = message;
    if (type === "checkout") details.message = text(input.message, "Message", 1000);
    if (type === "reception" || type === "complaint") {
      details.subject = text(input.subject, "Subject", type === "complaint" ? 150 : 160);
      details.message = text(input.message, "Message", 2000);
    }
    if (type === "early_checkin" || type === "late_checkout") {
      const time = optionalText(input.time, "Preferred time", 30);
      if (time) details.time = time;
    }
    if (type === "airport_transfer") {
      details.flightNumber = optionalText(input.flightNumber, "Flight number", 40) ?? "";
      details.arrivalTime = optionalText(input.arrivalTime, "Arrival time", 40) ?? "";
      details.passengers = optionalText(input.passengers, "Passenger count", 3) ?? "";
      if (!details.arrivalTime || !details.passengers) {
        throw new BadRequestException(
          "Arrival time and passenger count are required for transfers",
        );
      }
    }
    if (type === "activity_reservation" || type === "additional_amenities") {
      details.item = text(
        input.item,
        type === "activity_reservation" ? "Activity" : "Amenity",
        120,
      );
      details.quantity = optionalText(input.quantity, "Quantity", 3) ?? "1";
    }
    if (type === "housekeeping" || type === "room_service") {
      details.item = text(
        input.item,
        type === "housekeeping" ? "Housekeeping request" : "Room service item",
        120,
      );
      details.quantity = optionalText(input.quantity, "Quantity", 3) ?? "1";
    }
    return details;
  }

  private async findBooking(authorization: string | undefined) {
    const match = /^Bearer ([A-Za-z0-9_-]{40,60})$/.exec(authorization ?? "");
    if (!match) throw new UnauthorizedException("A valid guest access link is required");
    const booking = await this.prisma.booking.findFirst({
      where: {
        portalAccessTokenHash: hashGuestPortalToken(match[1]),
        portalAccessTokenExpiresAt: { gt: new Date() },
        deletedAt: null,
        resort: { status: "active", deletedAt: null },
      },
      select: {
        id: true,
        resortId: true,
        guestId: true,
        reference: true,
        status: true,
        paymentStatus: true,
        currency: true,
        total: true,
        checkIn: true,
        checkOut: true,
        adults: true,
        children: true,
        guest: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            country: true,
            preferredLanguage: true,
          },
        },
        bookingGuests: {
          select: { firstName: true, lastName: true, email: true, phone: true },
        },
        items: {
          where: { status: "active" },
          select: {
            quantity: true,
            checkIn: true,
            checkOut: true,
            roomType: { select: { name: true } },
          },
        },
        resort: { select: { name: true, timezone: true, currency: true } },
      },
    });
    if (!booking) throw new UnauthorizedException("This guest access link is invalid or expired");
    return booking;
  }
}
