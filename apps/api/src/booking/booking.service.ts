import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, Resort } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import { GuestIdentityService } from "../crm/guest-identity.service";
import { PlatformService } from "../platform/platform.service";
import {
  createGuestPortalToken,
  guestPortalTokenExpiry,
  guestPortalUrl,
  hashGuestPortalToken,
} from "../guest-portal/guest-portal-token";

const CANCELLED_BOOKING_STATUSES = ["cancelled", "no_show"];
const MAX_STAY_NIGHTS = 60;
const MAX_ROOMS_PER_BOOKING = 20;
const DEFAULT_CANCELLATION_POLICY = "Contact the resort for cancellation terms.";

type RoomSelection = {
  roomTypeId: string;
  ratePlanId: string;
  quantity: number;
  extraBeds: number;
};

type ServiceSelection = { serviceId: string; quantity: number };

type BookingRequest = {
  resort?: string;
  domain?: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  childAges: number[];
  selections: RoomSelection[];
  services: ServiceSelection[];
  couponCode?: string;
};

type CalculatedRoomLine = {
  roomTypeId: string;
  roomTypeName: string;
  imageUrl: string | null;
  ratePlanId: string;
  ratePlanName: string;
  mealPlan: string;
  packageDetails: Prisma.JsonValue;
  quantity: number;
  adults: number;
  children: number;
  childAges: number[];
  extraBeds: number;
  unitPrice: number;
  subtotal: number;
  tax: number;
  nightlyRates: Array<{ date: string; amount: number }>;
  cancellationPolicy: string;
};

type CalculatedServiceLine = {
  serviceId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
};

type CalculatedQuote = {
  currency: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  taxRate: number;
  taxInclusive: boolean;
  cancellationPolicy: string;
  lines: CalculatedRoomLine[];
  services: CalculatedServiceLine[];
  couponId: string | null;
  couponCode: string | null;
  snapshot: Prisma.InputJsonObject;
};

type Database = PrismaService | Prisma.TransactionClient;
type BookingReceipt = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  currency: string;
  total: Prisma.Decimal;
  checkIn: Date;
  checkOut: Date;
  completionHash: string | null;
  portalAccessTokenHash: string | null;
  portalAccessTokenExpiresAt: Date | null;
};

function requiredText(value: unknown, label: string, maxLength = 180): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new BadRequestException(`${label} is required and must be under ${maxLength} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maxLength = 500): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new BadRequestException(`${label} must be a string under ${maxLength} characters`);
  }
  return value.trim() || undefined;
}

function positiveInteger(value: unknown, label: string, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new BadRequestException(`${label} must be a whole number between 1 and ${max}`);
  }
  return parsed;
}

function nonNegativeInteger(value: unknown, label: string, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > max) {
    throw new BadRequestException(`${label} must be a whole number between 0 and ${max}`);
  }
  return parsed;
}

function moneyCents(value: Prisma.Decimal | number | string): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
    throw new BadRequestException("A configured price is outside the supported range");
  }
  return Math.round(amount * 100);
}

function dollars(cents: number): number {
  return Math.round(cents) / 100;
}

function dateValue(value: unknown, label: string): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(`${label} must be a date in YYYY-MM-DD format`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${label} is not a valid date`);
  }
  return date;
}

function dateText(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dateRange(start: Date, end: Date): Date[] {
  const result: Date[] = [];
  for (let cursor = new Date(start); cursor < end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    result.push(new Date(cursor));
  }
  return result;
}

function localDate(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function idempotencyKey(value: unknown): string {
  const key = requiredText(value, "Idempotency-Key", 120);
  if (!/^[\w.:/-]+$/.test(key)) throw new BadRequestException("Invalid Idempotency-Key");
  return key;
}

function requiredUuid(value: unknown, label: string): string {
  const parsed = requiredText(value, label, 80);
  if (!/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(parsed)) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return parsed;
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function jsonObject(value: Prisma.JsonValue): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ConflictException("Stored booking details are invalid");
  }
  return value as Record<string, unknown>;
}

function normalizedRequest(body: Record<string, unknown>): BookingRequest {
  const checkIn = requiredText(body.checkIn, "Check-in date", 10);
  const checkOut = requiredText(body.checkOut, "Check-out date", 10);
  const adults = positiveInteger(body.adults, "Adults", 40);
  const ageValue = body.childAges ?? [];
  if (!Array.isArray(ageValue)) throw new BadRequestException("Child ages must be a list");
  const childAges = ageValue.map((age, index) => {
    const parsed = nonNegativeInteger(age, `Child age ${index + 1}`, 17);
    return parsed;
  });
  const children =
    body.children === undefined
      ? childAges.length
      : nonNegativeInteger(body.children, "Children", 40);
  if (childAges.length > children) {
    throw new BadRequestException("There cannot be more child ages than children");
  }

  if (!Array.isArray(body.selections) || body.selections.length < 1) {
    throw new BadRequestException("Select at least one room and rate plan");
  }
  if (body.selections.length > 10)
    throw new BadRequestException("Select no more than 10 room types");

  const selectionMap = new Map<string, RoomSelection>();
  for (const [index, raw] of body.selections.entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new BadRequestException(`Room selection ${index + 1} is invalid`);
    }
    const item = raw as Record<string, unknown>;
    const roomTypeId = requiredUuid(item.roomTypeId, "Room category");
    const ratePlanId = requiredUuid(item.ratePlanId, "Rate plan");
    const quantity = positiveInteger(item.quantity, "Room quantity", MAX_ROOMS_PER_BOOKING);
    const extraBeds = nonNegativeInteger(item.extraBeds ?? 0, "Extra beds", MAX_ROOMS_PER_BOOKING);
    const key = `${roomTypeId}:${ratePlanId}`;
    const current = selectionMap.get(key);
    if (current) {
      current.quantity += quantity;
      current.extraBeds += extraBeds;
      if (current.quantity > MAX_ROOMS_PER_BOOKING) {
        throw new BadRequestException(`No more than ${MAX_ROOMS_PER_BOOKING} rooms can be booked`);
      }
    } else {
      selectionMap.set(key, { roomTypeId, ratePlanId, quantity, extraBeds });
    }
  }

  const roomCount = [...selectionMap.values()].reduce((total, item) => total + item.quantity, 0);
  if (roomCount > MAX_ROOMS_PER_BOOKING) {
    throw new BadRequestException(`No more than ${MAX_ROOMS_PER_BOOKING} rooms can be booked`);
  }

  const rawServices = body.services ?? [];
  if (!Array.isArray(rawServices)) throw new BadRequestException("Services must be a list");
  const serviceMap = new Map<string, number>();
  for (const [index, raw] of rawServices.entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new BadRequestException(`Service ${index + 1} is invalid`);
    }
    const item = raw as Record<string, unknown>;
    const serviceId = requiredUuid(item.serviceId, "Service");
    const quantity = positiveInteger(item.quantity, "Service quantity", 20);
    serviceMap.set(serviceId, (serviceMap.get(serviceId) ?? 0) + quantity);
  }
  if (serviceMap.size > 20)
    throw new BadRequestException("Select no more than 20 optional services");

  const resort = optionalText(body.resort ?? body.resortSlug, "Resort", 100);
  const domain = optionalText(body.domain, "Resort domain", 255)?.toLowerCase();
  const couponCode = optionalText(body.couponCode, "Coupon", 80)?.toUpperCase();
  const request: BookingRequest = {
    ...(resort ? { resort } : {}),
    ...(domain ? { domain } : {}),
    checkIn,
    checkOut,
    adults,
    children,
    childAges,
    selections: [...selectionMap.values()].sort((a, b) =>
      `${a.roomTypeId}:${a.ratePlanId}`.localeCompare(`${b.roomTypeId}:${b.ratePlanId}`),
    ),
    services: [...serviceMap.entries()]
      .map(([serviceId, quantity]) => ({ serviceId, quantity }))
      .sort((a, b) => a.serviceId.localeCompare(b.serviceId)),
    ...(couponCode ? { couponCode } : {}),
  };
  return request;
}

function guestDetails(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Guest details are required");
  }
  const body = value as Record<string, unknown>;
  const firstName = requiredText(body.firstName, "First name", 100);
  const lastName = requiredText(body.lastName, "Last name", 100);
  const email = requiredText(body.email, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("A valid guest email is required");
  }
  const phone = optionalText(body.phone, "Phone", 40);
  const country = optionalText(body.country, "Country", 100);
  const preferredLanguage = optionalText(body.preferredLanguage, "Preferred language", 20);
  return {
    firstName,
    lastName,
    email,
    phone,
    country,
    preferredLanguage,
    marketingConsent: body.marketingConsent === true,
  };
}

@Injectable()
export class BookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly guestIdentities: GuestIdentityService,
    private readonly platform: PlatformService,
  ) {}

  async availability(query: Record<string, unknown>, host?: string) {
    const resort = await this.resolveResort(query.resort ?? query.resortSlug, query.domain ?? host);
    const request = normalizedRequest({
      ...query,
      resort: resort.slug,
      selections: [
        {
          roomTypeId: "00000000-0000-4000-8000-000000000001",
          ratePlanId: "00000000-0000-4000-8000-000000000001",
          quantity: query.rooms ?? 1,
        },
      ],
    });
    const stay = this.validateStay(resort, request.checkIn, request.checkOut);
    await this.releaseExpiredHolds(resort.id);

    const requestedRooms = request.selections[0].quantity;
    const selectedGuestCount = request.adults + request.children;
    const roomTypes = await this.prisma.roomType.findMany({
      where: { resortId: resort.id, status: "active", archivedAt: null, deletedAt: null },
      include: {
        amenities: { where: { status: "active" }, orderBy: { name: "asc" } },
        ratePlans: {
          where: { status: "active", archivedAt: null, deletedAt: null, currency: resort.currency },
          include: {
            seasonalRates: {
              where: {
                status: "active",
                startDate: { lt: stay.checkOut },
                endDate: { gt: stay.checkIn },
              },
              orderBy: { startDate: "desc" },
            },
          },
          orderBy: { name: "asc" },
        },
        _count: {
          select: {
            rooms: {
              where: {
                status: { notIn: ["inactive", "maintenance", "out_of_order"] },
                archivedAt: null,
                deletedAt: null,
              },
            },
          },
        },
      },
      orderBy: { name: "asc" },
    });

    const result = [];
    for (const type of roomTypes) {
      const availableRooms = await this.availableRoomCount(
        resort.id,
        type.id,
        type._count.rooms,
        stay.dates,
      );
      const quoteRooms = Math.min(
        Math.max(requestedRooms, Math.ceil(selectedGuestCount / type.maxOccupancy)),
        availableRooms,
      );
      const available =
        availableRooms > 0 && selectedGuestCount <= type.maxOccupancy * availableRooms;
      const ratePlans = [];
      if (available) {
        for (const plan of type.ratePlans) {
          const quote = await this.calculateQuote(this.prisma, resort, {
            ...request,
            selections: [
              {
                roomTypeId: type.id,
                ratePlanId: plan.id,
                quantity: quoteRooms,
                extraBeds: 0,
              },
            ],
            services: [],
          });
          ratePlans.push({
            id: plan.id,
            name: plan.name,
            code: plan.code,
            currency: plan.currency,
            mealPlan: plan.mealPlan,
            packageDetails: plan.packageDetails,
            cancellationPolicy: plan.cancellationPolicy ?? quote.cancellationPolicy,
            baseAmount: Number(plan.baseAmount),
            quote: {
              subtotal: quote.subtotal,
              discount: quote.discount,
              tax: quote.tax,
              total: quote.total,
              nightlyRates: quote.lines[0]?.nightlyRates ?? [],
            },
          });
        }
      }
      if (available && ratePlans.length) {
        result.push({
          id: type.id,
          name: type.name,
          code: type.code,
          description: type.description,
          imageUrl: type.imageUrl,
          baseOccupancy: type.baseOccupancy,
          maxOccupancy: type.maxOccupancy,
          bedConfiguration: type.bedConfiguration,
          availableRooms,
          requestedRooms,
          amenities: type.amenities.map(({ id, name, code }) => ({ id, name, code })),
          ratePlans,
        });
      }
    }
    const settings = await this.bookingSettings(this.prisma, resort.id);
    const services = await this.prisma.service.findMany({
      where: { resortId: resort.id, status: "active", deletedAt: null, currency: resort.currency },
      select: { id: true, name: true, code: true, price: true, currency: true },
      orderBy: { name: "asc" },
    });
    return {
      resort: { id: resort.id, name: resort.name, slug: resort.slug, currency: resort.currency },
      stay: {
        checkIn: request.checkIn,
        checkOut: request.checkOut,
        nights: stay.dates.length,
        adults: request.adults,
        children: request.children,
        childAges: request.childAges,
        rooms: requestedRooms,
      },
      bookingSettings: {
        childrenRequireAges: settings.childrenRequireAges,
        cancellationPolicy: settings.cancellationPolicy,
      },
      roomTypes: result,
      services: services.map((service) => ({ ...service, price: Number(service.price) })),
    };
  }

  async quote(body: Record<string, unknown>, host?: string) {
    const resort = await this.resolveResort(body.resort ?? body.resortSlug, body.domain ?? host);
    const request = normalizedRequest({ ...body, resort: resort.slug });
    this.validateStay(resort, request.checkIn, request.checkOut);
    await this.releaseExpiredHolds(resort.id);
    const quote = await this.calculateQuote(this.prisma, resort, request);
    return this.publicQuote(quote);
  }

  async staffOptions(resortId: string) {
    const resort = await this.findResortById(this.prisma, resortId);
    const roomTypes = await this.prisma.roomType.findMany({
      where: { resortId, status: "active", archivedAt: null, deletedAt: null },
      select: {
        id: true,
        name: true,
        maxOccupancy: true,
        ratePlans: {
          where: {
            status: "active",
            archivedAt: null,
            deletedAt: null,
            currency: resort.currency,
          },
          select: { id: true, name: true, currency: true, baseAmount: true },
          orderBy: { name: "asc" },
        },
      },
      orderBy: { name: "asc" },
    });
    return {
      resort: { slug: resort.slug, currency: resort.currency },
      roomTypes,
    };
  }

  async createHold(body: Record<string, unknown>, host: string | undefined, keyValue: unknown) {
    const resort = await this.resolveResort(body.resort ?? body.resortSlug, body.domain ?? host);
    const request = normalizedRequest({ ...body, resort: resort.slug });
    const key = idempotencyKey(keyValue);
    const hash = requestHash(request);
    this.validateStay(resort, request.checkIn, request.checkOut);
    await this.releaseExpiredHolds(resort.id);

    const prior = await this.prisma.inventoryHold.findUnique({
      where: { resortId_idempotencyKey: { resortId: resort.id, idempotencyKey: key } },
    });
    if (prior) return this.existingHold(prior, hash);

    try {
      const hold = await this.prisma.$transaction(
        async (tx) => {
          const freshResort = await this.findResortById(tx, resort.id);
          const quote = await this.calculateQuote(tx, freshResort, request);
          const settings = await this.bookingSettings(tx, resort.id);
          const now = new Date();
          const expiresAt = new Date(now.getTime() + settings.holdMinutes * 60_000);
          const hold = await tx.inventoryHold.create({
            data: {
              resortId: resort.id,
              idempotencyKey: key,
              requestHash: hash,
              expiresAt,
              request: request as Prisma.InputJsonObject,
              priceSnapshot: quote.snapshot,
              currency: quote.currency,
              subtotal: new Prisma.Decimal(quote.subtotal),
              discount: new Prisma.Decimal(quote.discount),
              tax: new Prisma.Decimal(quote.tax),
              total: new Prisma.Decimal(quote.total),
              couponId: quote.couponId,
              couponCode: quote.couponCode,
              couponReserved: Boolean(quote.couponId),
            },
          });
          if (quote.couponId) await this.reserveCoupon(tx, resort.id, quote.couponId);
          await this.reserveInventory(tx, hold.id, resort.id, request);
          return hold;
        },
        { timeout: 15_000 },
      );
      return {
        id: hold.id,
        status: hold.status,
        expiresAt: hold.expiresAt,
        price: this.publicQuoteFromSnapshot(hold.priceSnapshot),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.prisma.inventoryHold.findUnique({
          where: { resortId_idempotencyKey: { resortId: resort.id, idempotencyKey: key } },
        });
        if (raced) return this.existingHold(raced, hash);
      }
      throw error;
    }
  }

  async publicHold(idValue: unknown, query: Record<string, unknown>, host?: string) {
    const resort = await this.resolveResort(query.resort ?? query.resortSlug, query.domain ?? host);
    const id = requiredUuid(idValue, "Inventory hold");
    const hold = await this.prisma.inventoryHold.findFirst({
      where: { id, resortId: resort.id },
    });
    if (!hold) throw new NotFoundException("Inventory hold not found");
    if (hold.status !== "active" || hold.expiresAt <= new Date()) {
      throw new ConflictException("The inventory hold is no longer active");
    }
    const request = jsonObject(hold.request);
    const selections = Array.isArray(request.selections) ? request.selections : [];
    const roomCount = selections.reduce((total, selection) => {
      if (!selection || typeof selection !== "object" || Array.isArray(selection)) return total;
      const quantity = Number((selection as Record<string, unknown>).quantity);
      return total + (Number.isInteger(quantity) && quantity > 0 ? quantity : 0);
    }, 0);
    return {
      id: hold.id,
      status: hold.status,
      expiresAt: hold.expiresAt,
      roomCount,
      stay: {
        checkIn: request.checkIn,
        checkOut: request.checkOut,
      },
      resort: { name: resort.name, slug: resort.slug },
      price: this.publicQuoteFromSnapshot(hold.priceSnapshot),
    };
  }

  async complete(body: Record<string, unknown>, host: string | undefined, keyValue: unknown) {
    const resort = await this.resolveResort(body.resort ?? body.resortSlug, body.domain ?? host);
    const holdId = requiredUuid(body.holdId, "Inventory hold");
    const guest = guestDetails(body.guest);
    const termsAccepted = body.termsAccepted === true;
    if (!termsAccepted) throw new BadRequestException("Accept the booking terms to continue");
    const key = idempotencyKey(keyValue);
    const hash = requestHash({ holdId, guest, termsAccepted });
    const existing = await this.prisma.booking.findUnique({
      where: { resortId_idempotencyKey: { resortId: resort.id, idempotencyKey: key } },
      include: { items: true },
    });
    if (existing) {
      const portalToken = await this.replaceGuestPortalToken(
        resort.id,
        existing.id,
        existing.checkOut,
      );
      return {
        ...this.existingBooking(existing, hash),
        guestPortalUrl: guestPortalUrl(portalToken),
        paymentRequired: true,
        message: "Reservation received. Payment is pending; this reservation is not yet confirmed.",
      };
    }

    await this.releaseExpiredHolds(resort.id);
    const portalToken = createGuestPortalToken();
    const portalTokenHash = hashGuestPortalToken(portalToken);
    let result: { expired: true } | { expired: false; booking: BookingReceipt; created: boolean };
    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`
        SELECT "id" FROM "inventory_holds"
        WHERE "id" = ${holdId}::uuid AND "resort_id" = ${resort.id}::uuid
        FOR UPDATE
      `;
          const duplicate = await tx.booking.findUnique({
            where: { resortId_idempotencyKey: { resortId: resort.id, idempotencyKey: key } },
          });
          if (duplicate) return { expired: false as const, booking: duplicate, created: false };
          const hold = await tx.inventoryHold.findFirst({
            where: { id: holdId, resortId: resort.id },
            include: { days: true },
          });
          if (!hold) throw new NotFoundException("Inventory hold not found");
          if (hold.status !== "active" || hold.expiresAt <= new Date()) {
            if (hold.status === "active") await this.releaseHoldTx(tx, hold.id, "expired");
            return { expired: true as const };
          }

          const booking = await this.createBookingFromHold(tx, {
            resort,
            hold,
            guest,
            idempotencyKey: key,
            completionHash: hash,
            termsAcceptedAt: new Date(),
            status: "pending",
            source: "direct",
            portalAccessTokenHash: portalTokenHash,
            portalAccessTokenExpiresAt: guestPortalTokenExpiry(
              dateValue(jsonObject(hold.request).checkOut, "Check-out date"),
            ),
          });
          return { expired: false as const, booking, created: true };
        },
        { timeout: 15_000 },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.prisma.booking.findUnique({
          where: { resortId_idempotencyKey: { resortId: resort.id, idempotencyKey: key } },
        });
        if (raced) {
          const replacementToken = await this.replaceGuestPortalToken(
            resort.id,
            raced.id,
            raced.checkOut,
          );
          return {
            ...this.existingBooking(raced, hash),
            guestPortalUrl: guestPortalUrl(replacementToken),
            paymentRequired: true,
            message:
              "Reservation received. Payment is pending; this reservation is not yet confirmed.",
          };
        }
      }
      throw error;
    }
    if (result.expired) throw new ConflictException("Your room hold has expired; search again");
    if (!result.created) {
      const replacementToken = await this.replaceGuestPortalToken(
        resort.id,
        result.booking.id,
        result.booking.checkOut,
      );
      return {
        ...this.existingBooking(result.booking, hash),
        guestPortalUrl: guestPortalUrl(replacementToken),
        paymentRequired: true,
        message: "Reservation received. Payment is pending; this reservation is not yet confirmed.",
      };
    }
    return {
      ...this.existingBooking(result.booking, hash),
      guestPortalUrl: guestPortalUrl(portalToken),
      paymentRequired: true,
      message: "Reservation received. Payment is pending; this reservation is not yet confirmed.",
    };
  }

  async issueGuestPortalLink(resortId: string, actorId: string, bookingId: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, resortId, deletedAt: null },
      select: { id: true, checkOut: true, reference: true },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    const token = await this.replaceGuestPortalToken(resortId, booking.id, booking.checkOut);
    await this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action: "guest_portal.access_link_issued",
        entityType: "booking",
        entityId: booking.id,
        afterData: {
          reference: booking.reference,
          expiresAt: guestPortalTokenExpiry(booking.checkOut),
        },
      },
    });
    return {
      bookingId: booking.id,
      reference: booking.reference,
      guestPortalUrl: guestPortalUrl(token),
      expiresAt: guestPortalTokenExpiry(booking.checkOut),
    };
  }

  private async replaceGuestPortalToken(
    resortId: string,
    bookingId: string,
    checkOut: Date,
  ): Promise<string> {
    const token = createGuestPortalToken();
    await this.prisma.booking.updateMany({
      where: { id: bookingId, resortId, deletedAt: null },
      data: {
        portalAccessTokenHash: hashGuestPortalToken(token),
        portalAccessTokenExpiresAt: guestPortalTokenExpiry(checkOut),
      },
    });
    return token;
  }

  async releaseHold(body: Record<string, unknown>, holdId: string, host?: string) {
    holdId = requiredUuid(holdId, "Inventory hold");
    const resort = await this.resolveResort(body.resort ?? body.resortSlug, body.domain ?? host);
    const released = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "inventory_holds"
        WHERE "id" = ${holdId}::uuid AND "resort_id" = ${resort.id}::uuid
        FOR UPDATE
      `;
      const hold = await tx.inventoryHold.findFirst({
        where: { id: holdId, resortId: resort.id },
        select: { id: true, status: true },
      });
      if (!hold) throw new NotFoundException("Inventory hold not found");
      if (hold.status !== "active") return false;
      await this.releaseHoldTx(tx, hold.id, "released");
      return true;
    });
    return { released };
  }

  async createManualBooking(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
    keyValue: unknown,
  ) {
    const resort = await this.findResortById(this.prisma, resortId);
    const request = normalizedRequest({ ...body, resort: resort.slug });
    const guest = guestDetails(body.guest);
    const key = idempotencyKey(keyValue);
    const hash = requestHash({ request, guest });
    await this.releaseExpiredHolds(resortId);
    const existing = await this.prisma.booking.findUnique({
      where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
      include: { items: true },
    });
    if (existing) {
      return {
        ...this.existingBooking(existing, hash),
        paymentRequired: false,
        message:
          "Manual reservation created. Payment remains pending until recorded by the resort.",
      };
    }
    this.validateStay(resort, request.checkIn, request.checkOut);
    let result: BookingReceipt;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const quote = await this.calculateQuote(tx, resort, request);
        const settings = await this.bookingSettings(tx, resortId);
        const hold = await tx.inventoryHold.create({
          data: {
            resortId,
            idempotencyKey: `staff-${randomUUID()}`,
            requestHash: hash,
            status: "active",
            expiresAt: new Date(Date.now() + settings.holdMinutes * 60_000),
            request: request as Prisma.InputJsonObject,
            priceSnapshot: quote.snapshot,
            currency: quote.currency,
            subtotal: new Prisma.Decimal(quote.subtotal),
            discount: new Prisma.Decimal(quote.discount),
            tax: new Prisma.Decimal(quote.tax),
            total: new Prisma.Decimal(quote.total),
            couponId: quote.couponId,
            couponCode: quote.couponCode,
            couponReserved: Boolean(quote.couponId),
          },
        });
        if (quote.couponId) await this.reserveCoupon(tx, resortId, quote.couponId);
        await this.reserveInventory(tx, hold.id, resortId, request);
        const held = await tx.inventoryHold.findUnique({
          where: { id: hold.id },
          include: { days: true },
        });
        if (!held) throw new ConflictException("Unable to create the manual inventory hold");
        return this.createBookingFromHold(tx, {
          resort,
          hold: held,
          guest,
          idempotencyKey: key,
          completionHash: hash,
          termsAcceptedAt: null,
          status: "confirmed",
          source: "staff",
          actorId,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.prisma.booking.findUnique({
          where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
        });
        if (raced) return this.existingBooking(raced, hash);
      }
      throw error;
    }
    return {
      ...this.existingBooking(result, hash),
      paymentRequired: false,
      message: "Manual reservation created. Payment remains pending until recorded by the resort.",
    };
  }

  async releaseExpiredHolds(resortId?: string): Promise<number> {
    let released = 0;
    while (true) {
      const expired = await this.prisma.inventoryHold.findMany({
        where: {
          status: "active",
          expiresAt: { lte: new Date() },
          ...(resortId ? { resortId } : {}),
        },
        select: { id: true, resortId: true },
        take: 100,
        orderBy: { expiresAt: "asc" },
      });
      if (!expired.length) return released;
      for (const hold of expired) {
        const didRelease = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT "id" FROM "inventory_holds"
            WHERE "id" = ${hold.id}::uuid
            FOR UPDATE
          `;
          const current = await tx.inventoryHold.findUnique({
            where: { id: hold.id },
            select: { id: true, status: true, expiresAt: true },
          });
          if (!current || current.status !== "active" || current.expiresAt > new Date()) {
            return false;
          }
          await this.releaseHoldTx(tx, current.id, "expired");
          return true;
        });
        if (didRelease) released += 1;
      }
    }
  }

  private async resolveResort(slugValue: unknown, domainValue: unknown): Promise<Resort> {
    const slug = optionalText(slugValue, "Resort", 100);
    const domain = optionalText(domainValue, "Resort domain", 255)?.toLowerCase();
    if (!slug && !domain) throw new BadRequestException("Resort is required");
    const resort = await this.prisma.resort.findFirst({
      where: {
        status: "active",
        deletedAt: null,
        ...(slug
          ? { slug }
          : {
              domains: {
                some: { domain, status: "verified", deletedAt: null },
              },
            }),
      },
    });
    if (!resort) throw new NotFoundException("Resort booking page not found");
    await this.platform.assertModuleEntitled(resort.id, "booking_engine");
    return resort;
  }

  private async findResortById(db: Database, resortId: string): Promise<Resort> {
    const resort = await db.resort.findFirst({
      where: { id: resortId, status: "active", deletedAt: null },
    });
    if (!resort) throw new NotFoundException("Resort booking page not found");
    return resort;
  }

  private validateStay(resort: Resort, checkInValue: string, checkOutValue: string) {
    const checkIn = dateValue(checkInValue, "Check-in date");
    const checkOut = dateValue(checkOutValue, "Check-out date");
    const nights = Math.round((checkOut.getTime() - checkIn.getTime()) / 86_400_000);
    if (nights < 1 || nights > MAX_STAY_NIGHTS) {
      throw new BadRequestException(`Stay must be between 1 and ${MAX_STAY_NIGHTS} nights`);
    }
    if (checkInValue < localDate(resort.timezone)) {
      throw new BadRequestException("Check-in date cannot be in the past");
    }
    return { checkIn, checkOut, dates: dateRange(checkIn, checkOut) };
  }

  private async bookingSettings(db: Database, resortId: string) {
    const settings = await db.bookingSettings.findUnique({ where: { resortId } });
    return {
      taxRate: settings ? Number(settings.taxRate) : 0,
      taxInclusive: settings?.taxInclusive ?? false,
      holdMinutes: settings?.holdMinutes ?? 15,
      childrenRequireAges: settings?.childrenRequireAges ?? true,
      weekendDays: settings?.weekendDays ?? [5, 6],
      cancellationPolicy: settings?.cancellationPolicy ?? DEFAULT_CANCELLATION_POLICY,
    };
  }

  private async calculateQuote(
    db: Database,
    resort: Resort,
    request: BookingRequest,
  ): Promise<CalculatedQuote> {
    const stay = this.validateStay(resort, request.checkIn, request.checkOut);
    const settings = await this.bookingSettings(db, resort.id);
    if (
      settings.childrenRequireAges &&
      request.children > 0 &&
      request.childAges.length !== request.children
    ) {
      throw new BadRequestException("Enter the age of every child to continue");
    }

    const roomTypeIds = [...new Set(request.selections.map(({ roomTypeId }) => roomTypeId))];
    const ratePlanIds = [...new Set(request.selections.map(({ ratePlanId }) => ratePlanId))];
    const roomTypes = await db.roomType.findMany({
      where: {
        id: { in: roomTypeIds },
        resortId: resort.id,
        status: "active",
        archivedAt: null,
        deletedAt: null,
      },
      include: {
        ratePlans: {
          where: {
            id: { in: ratePlanIds },
            resortId: resort.id,
            status: "active",
            archivedAt: null,
            deletedAt: null,
          },
          include: {
            seasonalRates: {
              where: {
                status: "active",
                startDate: { lt: stay.checkOut },
                endDate: { gt: stay.checkIn },
              },
              orderBy: { startDate: "desc" },
            },
          },
        },
      },
    });
    if (roomTypes.length !== roomTypeIds.length)
      throw new NotFoundException("Room category not found");

    const selected = request.selections.map((selection) => {
      const roomType = roomTypes.find(({ id }) => id === selection.roomTypeId)!;
      const ratePlan = roomType.ratePlans.find(({ id }) => id === selection.ratePlanId);
      if (!ratePlan) throw new NotFoundException("Rate plan not found for this room category");
      if (ratePlan.currency !== resort.currency) {
        throw new BadRequestException("Rate plan currency must match the resort currency");
      }
      if (
        selection.extraBeds >
        selection.quantity * (roomType.maxOccupancy - roomType.baseOccupancy)
      ) {
        throw new BadRequestException("Extra beds exceed the room category capacity");
      }
      return { ...selection, roomType, ratePlan };
    });

    const totalRooms = selected.reduce((total, line) => total + line.quantity, 0);
    const totalGuests = request.adults + request.children;
    const maximumGuests = selected.reduce(
      (total, line) => total + line.quantity * line.roomType.maxOccupancy,
      0,
    );
    if (totalGuests > maximumGuests) {
      throw new BadRequestException("Selected rooms do not have enough capacity for your guests");
    }
    if (totalRooms > MAX_ROOMS_PER_BOOKING) {
      throw new BadRequestException(`No more than ${MAX_ROOMS_PER_BOOKING} rooms can be booked`);
    }

    let unassignedAdults = request.adults;
    const adultsByLine = selected.map((line) => {
      const count = Math.min(line.quantity * line.roomType.baseOccupancy, unassignedAdults);
      unassignedAdults -= count;
      return count;
    });
    for (let index = 0; index < selected.length && unassignedAdults > 0; index += 1) {
      const capacity =
        selected[index].quantity *
        (selected[index].roomType.maxOccupancy - selected[index].roomType.baseOccupancy);
      const extra = Math.min(capacity, unassignedAdults);
      adultsByLine[index] += extra;
      unassignedAdults -= extra;
    }
    if (unassignedAdults > 0) {
      throw new BadRequestException("Selected rooms cannot accommodate the requested adults");
    }

    const childAges = Array.from(
      { length: request.children },
      (_, index) => request.childAges[index] ?? -1,
    );
    const childrenByLine: number[][] = selected.map(() => []);
    let ageOffset = 0;
    for (let index = 0; index < selected.length && ageOffset < childAges.length; index += 1) {
      const capacity =
        selected[index].quantity * selected[index].roomType.maxOccupancy - adultsByLine[index];
      const count = Math.min(capacity, childAges.length - ageOffset);
      childrenByLine[index] = childAges.slice(ageOffset, ageOffset + count);
      ageOffset += count;
    }
    if (ageOffset < childAges.length) {
      throw new BadRequestException("Selected rooms cannot accommodate the requested children");
    }

    const roomLines: CalculatedRoomLine[] = selected.map((line, index) => {
      const extraAdults = Math.max(
        0,
        adultsByLine[index] - line.quantity * line.roomType.baseOccupancy,
      );
      const assignedChildAges = childrenByLine[index];
      const children = assignedChildAges.length;
      const nightlyRates = stay.dates.map((date) => {
        const day = date.getUTCDay();
        const seasonal = line.ratePlan.seasonalRates.find(
          (rate) => rate.startDate <= date && rate.endDate > date,
        );
        const standard = settings.weekendDays.includes(day)
          ? (line.ratePlan.weekendAmount ?? line.ratePlan.baseAmount)
          : (line.ratePlan.weekdayAmount ?? line.ratePlan.baseAmount);
        const nightlyRoom = moneyCents(seasonal?.amount ?? standard) * line.quantity;
        const adultCharge = moneyCents(line.ratePlan.extraAdultAmount) * extraAdults;
        const childCharge = assignedChildAges.reduce(
          (sum, age) =>
            sum + this.childPriceCents(line.ratePlan.childPricing, age, line.ratePlan.childAmount),
          0,
        );
        const bedCharge = moneyCents(line.ratePlan.extraBedAmount) * line.extraBeds;
        return {
          date: dateText(date),
          cents: nightlyRoom + adultCharge + childCharge + bedCharge,
        };
      });
      const subtotalCents = nightlyRates.reduce((sum, night) => sum + night.cents, 0);
      return {
        roomTypeId: line.roomType.id,
        roomTypeName: line.roomType.name,
        imageUrl: line.roomType.imageUrl,
        ratePlanId: line.ratePlan.id,
        ratePlanName: line.ratePlan.name,
        mealPlan: line.ratePlan.mealPlan,
        packageDetails: line.ratePlan.packageDetails,
        quantity: line.quantity,
        adults: adultsByLine[index],
        children,
        childAges: assignedChildAges.filter((age) => age >= 0),
        extraBeds: line.extraBeds,
        unitPrice: dollars(Math.round(subtotalCents / (stay.dates.length * line.quantity))),
        subtotal: dollars(subtotalCents),
        tax: 0,
        nightlyRates: nightlyRates.map(({ date, cents }) => ({ date, amount: dollars(cents) })),
        cancellationPolicy: line.ratePlan.cancellationPolicy ?? settings.cancellationPolicy,
      };
    });

    const services = request.services.length
      ? await db.service.findMany({
          where: {
            id: { in: request.services.map(({ serviceId }) => serviceId) },
            resortId: resort.id,
            status: "active",
            deletedAt: null,
          },
        })
      : [];
    if (services.length !== request.services.length)
      throw new NotFoundException("Service not found");
    const serviceLines = services.map((service) => {
      if (service.currency !== resort.currency) {
        throw new BadRequestException("Service currency must match the resort currency");
      }
      const selection = request.services.find(({ serviceId }) => serviceId === service.id)!;
      const unitCents = moneyCents(service.price);
      return {
        serviceId: service.id,
        name: service.name,
        quantity: selection.quantity,
        unitPrice: dollars(unitCents),
        subtotal: dollars(unitCents * selection.quantity),
      };
    });

    const subtotalCents =
      roomLines.reduce((sum, line) => sum + moneyCents(line.subtotal), 0) +
      serviceLines.reduce((sum, line) => sum + moneyCents(line.subtotal), 0);
    const couponCode = request.couponCode ?? null;
    const coupon = couponCode
      ? await db.coupon.findFirst({
          where: {
            resortId: resort.id,
            code: couponCode,
            status: "active",
            deletedAt: null,
            OR: [{ startAt: null }, { startAt: { lte: new Date() } }],
            AND: [{ OR: [{ endAt: null }, { endAt: { gt: new Date() } }] }],
          },
        })
      : null;
    if (couponCode && !coupon) throw new BadRequestException("Coupon is invalid or expired");
    let discountCents = 0;
    if (coupon) {
      if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
        throw new BadRequestException("Coupon has reached its usage limit");
      }
      const value = Number(coupon.value);
      if (["percentage", "percent"].includes(coupon.type)) {
        if (value <= 0 || value > 100)
          throw new BadRequestException("Coupon percentage is invalid");
        discountCents = Math.round((subtotalCents * value) / 100);
      } else if (["fixed", "amount"].includes(coupon.type)) {
        discountCents = moneyCents(coupon.value);
      } else {
        throw new BadRequestException("Coupon type is not supported");
      }
      discountCents = Math.min(discountCents, subtotalCents);
    }
    const taxableCents = Math.max(0, subtotalCents - discountCents);
    const taxRateBasisPoints = Math.round(settings.taxRate * 100);
    const taxCents = settings.taxInclusive
      ? Math.round((taxableCents * taxRateBasisPoints) / (10_000 + taxRateBasisPoints))
      : Math.round((taxableCents * taxRateBasisPoints) / 10_000);
    const totalCents = settings.taxInclusive ? taxableCents : taxableCents + taxCents;
    const perLineTax = this.allocateTax(taxCents, [
      ...roomLines.map((line) => moneyCents(line.subtotal)),
      ...serviceLines.map((line) => moneyCents(line.subtotal)),
    ]);
    roomLines.forEach((line, index) => {
      line.tax = dollars(perLineTax[index]);
    });

    const cancellationPolicy =
      roomLines.find((line) => line.cancellationPolicy)?.cancellationPolicy ??
      settings.cancellationPolicy;
    const snapshot: Prisma.InputJsonObject = {
      checkIn: request.checkIn,
      checkOut: request.checkOut,
      nights: stay.dates.length,
      adults: request.adults,
      children: request.children,
      childAges: request.childAges,
      currency: resort.currency,
      lines: roomLines as unknown as Prisma.InputJsonArray,
      services: serviceLines as unknown as Prisma.InputJsonArray,
      coupon: coupon ? { code: coupon.code, type: coupon.type, value: Number(coupon.value) } : null,
      subtotal: dollars(subtotalCents),
      discount: dollars(discountCents),
      taxRate: settings.taxRate,
      taxInclusive: settings.taxInclusive,
      tax: dollars(taxCents),
      total: dollars(totalCents),
      cancellationPolicy,
    };
    return {
      currency: resort.currency,
      subtotal: dollars(subtotalCents),
      discount: dollars(discountCents),
      tax: dollars(taxCents),
      total: dollars(totalCents),
      taxRate: settings.taxRate,
      taxInclusive: settings.taxInclusive,
      cancellationPolicy,
      lines: roomLines,
      services: serviceLines,
      couponId: coupon?.id ?? null,
      couponCode: coupon?.code ?? null,
      snapshot,
    };
  }

  private childPriceCents(
    pricing: Prisma.JsonValue,
    age: number,
    defaultAmount: Prisma.Decimal,
  ): number {
    if (Array.isArray(pricing) && age >= 0) {
      const matching = pricing
        .filter(
          (rule): rule is Prisma.JsonObject =>
            Boolean(rule) && typeof rule === "object" && !Array.isArray(rule),
        )
        .map((rule) => ({
          maxAge: Number(rule.maxAge),
          amount: Number(rule.amount),
        }))
        .filter(
          (rule) =>
            Number.isInteger(rule.maxAge) &&
            rule.maxAge >= age &&
            Number.isFinite(rule.amount) &&
            rule.amount >= 0,
        )
        .sort((a, b) => a.maxAge - b.maxAge)[0];
      if (matching) return moneyCents(matching.amount);
    }
    return moneyCents(defaultAmount);
  }

  private allocateTax(totalTax: number, weights: number[]): number[] {
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    if (!weights.length) return [];
    let remaining = totalTax;
    return weights.map((weight, index) => {
      const tax =
        index === weights.length - 1
          ? remaining
          : totalWeight
            ? Math.round((totalTax * weight) / totalWeight)
            : 0;
      remaining -= tax;
      return tax;
    });
  }

  private publicQuote(quote: CalculatedQuote) {
    return {
      currency: quote.currency,
      subtotal: quote.subtotal,
      discount: quote.discount,
      tax: quote.tax,
      total: quote.total,
      taxRate: quote.taxRate,
      taxInclusive: quote.taxInclusive,
      cancellationPolicy: quote.cancellationPolicy,
      lines: quote.lines,
      services: quote.services,
      couponCode: quote.couponCode,
    };
  }

  private publicQuoteFromSnapshot(snapshot: Prisma.JsonValue) {
    return jsonObject(snapshot);
  }

  private existingHold(
    hold: {
      id: string;
      status: string;
      expiresAt: Date;
      requestHash: string;
      priceSnapshot: Prisma.JsonValue;
    },
    hash: string,
  ) {
    if (hold.requestHash !== hash) {
      throw new ConflictException("Idempotency-Key was already used for a different request");
    }
    if (hold.status !== "active" || hold.expiresAt <= new Date()) {
      throw new ConflictException("The original inventory hold is no longer active");
    }
    return {
      id: hold.id,
      status: hold.status,
      expiresAt: hold.expiresAt,
      price: this.publicQuoteFromSnapshot(hold.priceSnapshot),
    };
  }

  private existingBooking(booking: BookingReceipt, hash: string) {
    if (booking.completionHash !== hash) {
      throw new ConflictException("Idempotency-Key was already used for a different request");
    }
    return {
      bookingId: booking.id,
      reference: booking.reference,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      currency: booking.currency,
      total: Number(booking.total),
      checkIn: dateText(booking.checkIn),
      checkOut: dateText(booking.checkOut),
    };
  }

  private async reserveCoupon(tx: Prisma.TransactionClient, resortId: string, couponId: string) {
    const coupon = await tx.coupon.findFirst({
      where: { id: couponId, resortId, status: "active", deletedAt: null },
      select: { id: true, maxUses: true, usedCount: true, startAt: true, endAt: true },
    });
    const now = new Date();
    if (
      !coupon ||
      (coupon.startAt && coupon.startAt > now) ||
      (coupon.endAt && coupon.endAt <= now)
    ) {
      throw new ConflictException("Coupon is no longer available");
    }
    const result = await tx.coupon.updateMany({
      where: {
        id: coupon.id,
        resortId,
        status: "active",
        deletedAt: null,
        ...(coupon.maxUses === null ? {} : { usedCount: { lt: coupon.maxUses } }),
      },
      data: { usedCount: { increment: 1 } },
    });
    if (!result.count) throw new ConflictException("Coupon has reached its usage limit");
  }

  private async reserveInventory(
    tx: Prisma.TransactionClient,
    holdId: string,
    resortId: string,
    request: BookingRequest,
  ) {
    const stay = this.validateStay(
      await this.findResortById(tx, resortId),
      request.checkIn,
      request.checkOut,
    );
    const grouped = new Map<string, { roomTypeId: string; quantity: number }>();
    for (const selection of request.selections) {
      const current = grouped.get(selection.roomTypeId);
      if (current) current.quantity += selection.quantity;
      else
        grouped.set(selection.roomTypeId, {
          roomTypeId: selection.roomTypeId,
          quantity: selection.quantity,
        });
    }
    const inventoryDays = [...grouped.values()]
      .flatMap((selection) => stay.dates.map((date) => ({ ...selection, date })))
      .sort(
        (a, b) => a.roomTypeId.localeCompare(b.roomTypeId) || a.date.getTime() - b.date.getTime(),
      );

    for (const selection of grouped.values()) {
      const physicalCount = await tx.room.count({
        where: {
          resortId,
          roomTypeId: selection.roomTypeId,
          status: { notIn: ["inactive", "maintenance", "out_of_order"] },
          archivedAt: null,
          deletedAt: null,
        },
      });
      if (!physicalCount) throw new ConflictException("Room category has no bookable rooms");
      await tx.roomInventory.createMany({
        data: stay.dates.map((date) => ({
          resortId,
          roomTypeId: selection.roomTypeId,
          date,
          totalCount: physicalCount,
          availableCount: physicalCount,
          soldCount: 0,
          blockedCount: 0,
          status: "open",
        })),
        skipDuplicates: true,
      });
    }

    for (const item of inventoryDays) {
      const rows = await tx.$queryRaw<
        Array<{ total_count: number; blocked_count: number; status: string }>
      >`
        SELECT "total_count", "blocked_count", "status"
        FROM "room_inventory"
        WHERE "resort_id" = ${resortId}::uuid
          AND "room_type_id" = ${item.roomTypeId}::uuid
          AND "date" = ${item.date}::date
        FOR UPDATE
      `;
      const inventory = rows[0];
      if (!inventory || inventory.status !== "open") {
        throw new ConflictException("Some selected dates are closed for booking");
      }
      const physicalCount = await tx.room.count({
        where: {
          resortId,
          roomTypeId: item.roomTypeId,
          status: { notIn: ["inactive", "maintenance", "out_of_order"] },
          archivedAt: null,
          deletedAt: null,
        },
      });
      const sold = await tx.bookingItem.aggregate({
        where: {
          resortId,
          roomTypeId: item.roomTypeId,
          status: "active",
          checkIn: { lte: item.date },
          checkOut: { gt: item.date },
          booking: {
            resortId,
            deletedAt: null,
            status: { notIn: CANCELLED_BOOKING_STATUSES },
          },
        },
        _sum: { quantity: true },
      });
      const activeHolds = await tx.inventoryHoldDay.aggregate({
        where: {
          resortId,
          roomTypeId: item.roomTypeId,
          date: item.date,
          hold: { status: "active", expiresAt: { gt: new Date() } },
        },
        _sum: { quantity: true },
      });
      const capacity = Math.min(Number(inventory.total_count), physicalCount);
      const soldCount = sold._sum.quantity ?? 0;
      const heldCount = activeHolds._sum.quantity ?? 0;
      const availableCount = Math.max(
        0,
        capacity - Number(inventory.blocked_count) - soldCount - heldCount,
      );
      if (availableCount < item.quantity) {
        throw new ConflictException("The selected room is no longer available for these dates");
      }
      await tx.roomInventory.update({
        where: {
          resortId_roomTypeId_date: {
            resortId,
            roomTypeId: item.roomTypeId,
            date: item.date,
          },
        },
        data: {
          totalCount: capacity,
          soldCount,
          availableCount: availableCount - item.quantity,
        },
      });
      await tx.inventoryHoldDay.create({
        data: {
          resortId,
          holdId,
          roomTypeId: item.roomTypeId,
          date: item.date,
          quantity: item.quantity,
        },
      });
    }
  }

  private async availableRoomCount(
    resortId: string,
    roomTypeId: string,
    physicalCount: number,
    dates: Date[],
  ): Promise<number> {
    if (!dates.length || !physicalCount) return 0;
    const [inventories, bookingItems, heldDays] = await Promise.all([
      this.prisma.roomInventory.findMany({
        where: {
          resortId,
          roomTypeId,
          date: { gte: dates[0], lt: new Date(dates[dates.length - 1].getTime() + 86_400_000) },
        },
        select: { date: true, totalCount: true, blockedCount: true, status: true },
      }),
      this.prisma.bookingItem.findMany({
        where: {
          resortId,
          roomTypeId,
          status: "active",
          checkIn: { lt: new Date(dates[dates.length - 1].getTime() + 86_400_000) },
          checkOut: { gt: dates[0] },
          booking: { resortId, deletedAt: null, status: { notIn: CANCELLED_BOOKING_STATUSES } },
        },
        select: { checkIn: true, checkOut: true, quantity: true },
      }),
      this.prisma.inventoryHoldDay.findMany({
        where: {
          resortId,
          roomTypeId,
          date: { gte: dates[0], lt: new Date(dates[dates.length - 1].getTime() + 86_400_000) },
          hold: { status: "active", expiresAt: { gt: new Date() } },
        },
        select: { date: true, quantity: true },
      }),
    ]);
    const inventoryByDate = new Map(inventories.map((item) => [dateText(item.date), item]));
    let minimum = physicalCount;
    for (const date of dates) {
      const key = dateText(date);
      const inventory = inventoryByDate.get(key);
      if (inventory?.status !== undefined && inventory.status !== "open") return 0;
      const total = Math.min(inventory?.totalCount ?? physicalCount, physicalCount);
      const blocked = inventory?.blockedCount ?? 0;
      const sold = bookingItems
        .filter((item) => item.checkIn <= date && item.checkOut > date)
        .reduce((sum, item) => sum + item.quantity, 0);
      const held = heldDays
        .filter((item) => dateText(item.date) === key)
        .reduce((sum, item) => sum + item.quantity, 0);
      minimum = Math.min(minimum, Math.max(0, total - blocked - sold - held));
    }
    return minimum;
  }

  private async releaseHoldTx(
    tx: Prisma.TransactionClient,
    holdId: string,
    status: "released" | "expired",
  ) {
    const hold = await tx.inventoryHold.findUnique({
      where: { id: holdId },
      include: { days: true },
    });
    if (!hold || hold.status !== "active") return;
    await tx.inventoryHold.update({
      where: { id: hold.id },
      data: { status, couponReserved: false },
    });
    if (hold.couponId && hold.couponReserved) {
      await tx.coupon.updateMany({
        where: { id: hold.couponId, resortId: hold.resortId, usedCount: { gt: 0 } },
        data: { usedCount: { decrement: 1 } },
      });
    }
    const sortedDays = [...hold.days].sort(
      (a, b) => a.roomTypeId.localeCompare(b.roomTypeId) || a.date.getTime() - b.date.getTime(),
    );
    for (const day of sortedDays) {
      await tx.$queryRaw`
        SELECT "id" FROM "room_inventory"
        WHERE "resort_id" = ${hold.resortId}::uuid
          AND "room_type_id" = ${day.roomTypeId}::uuid
          AND "date" = ${day.date}::date
        FOR UPDATE
      `;
      await this.refreshInventoryDay(tx, hold.resortId, day.roomTypeId, day.date);
    }
  }

  private async refreshInventoryDay(
    tx: Prisma.TransactionClient,
    resortId: string,
    roomTypeId: string,
    date: Date,
  ) {
    const inventory = await tx.roomInventory.findUnique({
      where: { resortId_roomTypeId_date: { resortId, roomTypeId, date } },
    });
    if (!inventory) return;
    const physicalCount = await tx.room.count({
      where: {
        resortId,
        roomTypeId,
        status: { notIn: ["inactive", "maintenance", "out_of_order"] },
        archivedAt: null,
        deletedAt: null,
      },
    });
    const sold = await tx.bookingItem.aggregate({
      where: {
        resortId,
        roomTypeId,
        status: "active",
        checkIn: { lte: date },
        checkOut: { gt: date },
        booking: { resortId, deletedAt: null, status: { notIn: CANCELLED_BOOKING_STATUSES } },
      },
      _sum: { quantity: true },
    });
    const held = await tx.inventoryHoldDay.aggregate({
      where: {
        resortId,
        roomTypeId,
        date,
        hold: { status: "active", expiresAt: { gt: new Date() } },
      },
      _sum: { quantity: true },
    });
    const totalCount = Math.min(inventory.totalCount, physicalCount);
    const soldCount = sold._sum.quantity ?? 0;
    const heldCount = held._sum.quantity ?? 0;
    await tx.roomInventory.update({
      where: { resortId_roomTypeId_date: { resortId, roomTypeId, date } },
      data: {
        totalCount,
        soldCount,
        availableCount: Math.max(0, totalCount - inventory.blockedCount - soldCount - heldCount),
      },
    });
  }

  private async createBookingFromHold(
    tx: Prisma.TransactionClient,
    options: {
      resort: Resort;
      hold: {
        id: string;
        resortId: string;
        request: Prisma.JsonValue;
        priceSnapshot: Prisma.JsonValue;
        currency: string;
        subtotal: Prisma.Decimal;
        discount: Prisma.Decimal;
        tax: Prisma.Decimal;
        total: Prisma.Decimal;
        couponCode: string | null;
        days: Array<{ roomTypeId: string; date: Date }>;
      };
      guest: ReturnType<typeof guestDetails>;
      idempotencyKey: string;
      completionHash: string;
      termsAcceptedAt: Date | null;
      status: "pending" | "confirmed";
      source: "direct" | "staff";
      actorId?: string;
      portalAccessTokenHash?: string;
      portalAccessTokenExpiresAt?: Date;
    },
  ) {
    const request = jsonObject(options.hold.request);
    const checkIn = dateValue(request.checkIn, "Check-in date");
    const checkOut = dateValue(request.checkOut, "Check-out date");
    const adults = positiveInteger(request.adults, "Adults", 40);
    const children = nonNegativeInteger(request.children, "Children", 40);
    const childAges = Array.isArray(request.childAges)
      ? request.childAges.map((age, index) => nonNegativeInteger(age, `Child age ${index + 1}`, 17))
      : [];
    const snapshot = jsonObject(options.hold.priceSnapshot);
    const lines = Array.isArray(snapshot.lines)
      ? snapshot.lines.map((line) => jsonObject(line as Prisma.JsonValue))
      : [];
    const services = Array.isArray(snapshot.services)
      ? snapshot.services.map((line) => jsonObject(line as Prisma.JsonValue))
      : [];
    const guest = await this.guestIdentities.upsert(
      tx,
      options.resort.id,
      options.guest,
      options.source === "staff" ? "staff" : "direct_booking",
    );
    if (options.guest.marketingConsent) {
      await tx.guestConsent.create({
        data: {
          resortId: options.resort.id,
          guestId: guest.id,
          purpose: "marketing",
          granted: true,
          source: options.source === "staff" ? "staff_booking" : "direct_booking",
        },
      });
      await tx.guestPreference.upsert({
        where: { guestId: guest.id },
        create: {
          resortId: options.resort.id,
          guestId: guest.id,
          marketingConsent: true,
          preferredChannel: "email",
          preferences: {},
        },
        update: { marketingConsent: true },
      });
    }
    const reference = `CR-${dateText(checkIn).replace(/-/g, "")}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const booking = await tx.booking.create({
      data: {
        resortId: options.resort.id,
        guestId: guest.id,
        holdId: options.hold.id,
        reference,
        status: options.status,
        paymentStatus: "pending",
        source: options.source,
        currency: options.hold.currency,
        subtotal: options.hold.subtotal,
        discount: options.hold.discount,
        tax: options.hold.tax,
        total: options.hold.total,
        adults,
        children,
        childAges,
        couponCode: options.hold.couponCode,
        priceSnapshot: options.hold.priceSnapshot as Prisma.InputJsonValue,
        cancellationPolicy:
          typeof snapshot.cancellationPolicy === "string"
            ? snapshot.cancellationPolicy
            : DEFAULT_CANCELLATION_POLICY,
        acceptedPolicyAt: options.termsAcceptedAt,
        idempotencyKey: options.idempotencyKey,
        completionHash: options.completionHash,
        portalAccessTokenHash: options.portalAccessTokenHash,
        portalAccessTokenExpiresAt: options.portalAccessTokenExpiresAt,
        checkIn,
        checkOut,
        bookingGuests: {
          create: {
            resortId: options.resort.id,
            guestId: guest.id,
            firstName: options.guest.firstName,
            lastName: options.guest.lastName,
            email: options.guest.email,
            phone: options.guest.phone,
          },
        },
        items: {
          create: lines.map((line) => ({
            resortId: options.resort.id,
            roomTypeId: String(line.roomTypeId),
            ratePlanId: String(line.ratePlanId),
            checkIn,
            checkOut,
            quantity: positiveInteger(line.quantity, "Room quantity", MAX_ROOMS_PER_BOOKING),
            adults: nonNegativeInteger(line.adults, "Adults", 40),
            children: nonNegativeInteger(line.children, "Children", 40),
            childAges: Array.isArray(line.childAges)
              ? line.childAges.map((age) => nonNegativeInteger(age, "Child age", 17))
              : [],
            unitPrice: new Prisma.Decimal(Number(line.unitPrice)),
            subtotal: new Prisma.Decimal(Number(line.subtotal)),
            tax: new Prisma.Decimal(Number(line.tax ?? 0)),
            priceSnapshot: line as Prisma.InputJsonValue,
          })),
        },
        serviceRequests: {
          create: services.map((line) => {
            const quantity = positiveInteger(line.quantity, "Service quantity", 20);
            const subtotal = Number(line.subtotal);
            return {
              resortId: options.resort.id,
              guestId: guest.id,
              serviceId: String(line.serviceId),
              quantity,
              unitPrice: new Prisma.Decimal(Number(line.unitPrice)),
              total: new Prisma.Decimal(subtotal),
              status: "requested",
            };
          }),
        },
      },
      include: { items: true, bookingGuests: true },
    });
    await tx.inventoryHold.update({
      where: { id: options.hold.id },
      data: { status: "converted", couponReserved: false },
    });
    const uniqueDays = new Map(
      options.hold.days.map((day) => [`${day.roomTypeId}:${dateText(day.date)}`, day]),
    );
    for (const day of [...uniqueDays.values()].sort(
      (a, b) => a.roomTypeId.localeCompare(b.roomTypeId) || a.date.getTime() - b.date.getTime(),
    )) {
      await this.refreshInventoryDay(tx, options.resort.id, day.roomTypeId, day.date);
    }
    await tx.auditLog.create({
      data: {
        resortId: options.resort.id,
        actorUserId: options.actorId ?? null,
        action: "booking.created",
        entityType: "booking",
        entityId: booking.id,
        afterData: {
          reference: booking.reference,
          source: booking.source,
          status: booking.status,
          paymentStatus: booking.paymentStatus,
          total: Number(booking.total),
        },
      },
    });
    return booking;
  }
}
