import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";
import {
  GuestIdentityInput,
  GuestIdentityService,
  normalizeGuestEmail,
  normalizeGuestPhone,
} from "./guest-identity.service";

const BOOKING_HISTORY_STATUSES = ["confirmed", "checked_in", "checked_out", "in_house"];
const SETTLED_PAYMENT_STATUSES = ["paid", "succeeded", "captured", "completed"];
const REFUNDED_STATUSES = ["succeeded", "completed"];

function text(value: unknown, label: string, maximum = 500): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${label} is required and must be under ${maximum} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maximum = 500): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return text(value, label, maximum);
}

function optionalDays(value: unknown, label: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 36500) {
    throw new BadRequestException(`${label} must be a whole number between 1 and 36500`);
  }
  return parsed;
}

function guestIdentity(body: Record<string, unknown>): GuestIdentityInput {
  const email = optionalText(body.email, "Email", 254)?.toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Invalid email address");
  }
  const guestType = optionalText(body.guestType, "Guest type", 40)?.toLowerCase();
  if (guestType && !["individual", "family", "couple", "corporate"].includes(guestType)) {
    throw new BadRequestException("Guest type must be individual, family, couple or corporate");
  }
  return {
    firstName: text(body.firstName, "First name", 100),
    lastName: text(body.lastName, "Last name", 100),
    email,
    phone: optionalText(body.phone, "Phone", 40),
    country: optionalText(body.country, "Country", 100),
    preferredLanguage: optionalText(body.preferredLanguage, "Preferred language", 20),
    guestType,
  };
}

function csvCell(value: unknown): string {
  const textValue = value === null || value === undefined ? "" : String(value);
  const safeValue =
    typeof value === "string" && /^[\s]*[=+\-@]/.test(textValue) ? `'${textValue}` : textValue;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

function numberValue(value: Prisma.Decimal | number | string | null | undefined): number {
  return Number(value ?? 0);
}

function jsonObject(value: unknown, label: string): Prisma.InputJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException(`${label} must be a JSON object`);
  }
  return value as Prisma.InputJsonObject;
}

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identities: GuestIdentityService,
  ) {}

  async listGuests(resortId: string, query: Record<string, unknown>, includeFinancials: boolean) {
    const search = optionalText(query.q, "Search", 120);
    const segment = optionalText(query.segment, "Segment", 40);
    const country = optionalText(query.country, "Country", 100);
    const consent = query.marketingConsent;
    const settings = await this.prisma.guestCRMSettings.findUnique({ where: { resortId } });
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { country: true },
    });
    const inactiveCutoff = new Date();
    inactiveCutoff.setDate(inactiveCutoff.getDate() - (settings?.inactiveDays ?? 365));
    const where: Prisma.GuestWhereInput = {
      resortId,
      deletedAt: null,
      status: { not: "merged" },
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: "insensitive" } },
              { lastName: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
              {
                identities: {
                  some: {
                    resortId,
                    normalizedValue: normalizeGuestEmail(search),
                  },
                },
              },
              {
                identities: {
                  some: {
                    resortId,
                    normalizedValue: normalizeGuestPhone(search),
                  },
                },
              },
            ],
          }
        : {}),
      ...(country ? { country: { equals: country, mode: "insensitive" } } : {}),
      ...(consent === "true" || consent === "false"
        ? { preference: { is: { marketingConsent: consent === "true" } } }
        : {}),
    };

    if (segment?.startsWith("automation:")) {
      const automationSegment = segment.slice("automation:".length).trim();
      if (!automationSegment || automationSegment.length > 80) {
        throw new BadRequestException("Automation segment filter is invalid");
      }
      where.automationSegment = automationSegment;
    } else
      switch (segment) {
        case "first_time":
          where.bookings = { none: { status: { in: BOOKING_HISTORY_STATUSES } } };
          break;
        case "returning":
          where.bookings = { some: { status: { in: BOOKING_HISTORY_STATUSES } } };
          break;
        case "families":
          where.bookings = {
            some: { status: { in: BOOKING_HISTORY_STATUSES }, children: { gt: 0 } },
          };
          break;
        case "couples":
          where.bookings = {
            some: { status: { in: BOOKING_HISTORY_STATUSES }, adults: 2, children: 0 },
          };
          break;
        case "corporate":
          where.guestType = "corporate";
          break;
        case "vip":
          where.isVip = true;
          break;
        case "inactive":
          where.AND = [
            { bookings: { some: { status: { in: BOOKING_HISTORY_STATUSES } } } },
            {
              bookings: {
                none: {
                  status: { in: BOOKING_HISTORY_STATUSES },
                  checkOut: { gte: inactiveCutoff },
                },
              },
            },
          ];
          break;
        case "international":
          if (resort?.country) {
            where.AND = [{ country: { not: null } }];
            where.NOT = { country: { equals: resort.country, mode: "insensitive" } };
          } else {
            where.id = "no-resort-country-configured";
          }
          break;
        case "high_value":
          break;
        case undefined:
        case "all":
          break;
        default:
          throw new BadRequestException("Unsupported guest segment");
      }

    const limit = query.limit === undefined ? 200 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new BadRequestException("Guest result limit must be between 1 and 500");
    }
    const threshold =
      settings?.highValueSpendThreshold === null || settings?.highValueSpendThreshold === undefined
        ? null
        : Number(settings.highValueSpendThreshold);
    if (segment === "returning") {
      const activeBookings = await this.prisma.booking.findMany({
        where: { resortId, status: { in: BOOKING_HISTORY_STATUSES } },
        select: { guestId: true },
      });
      const counts = new Map<string, number>();
      for (const booking of activeBookings) {
        counts.set(booking.guestId, (counts.get(booking.guestId) ?? 0) + 1);
      }
      where.id = { in: [...counts].filter(([, count]) => count > 1).map(([id]) => id) };
    }
    if (segment === "high_value") {
      if (threshold === null) {
        where.id = "high-value-threshold-not-configured";
      } else {
        const candidates = await this.prisma.guest.findMany({
          where,
          select: { id: true },
        });
        const totals = await this.spendingByGuest(
          resortId,
          candidates.map((guest) => guest.id),
        );
        where.id = {
          in: candidates
            .filter((guest) => {
              const totalSpending = totals.get(guest.id) ?? 0;
              return totalSpending > 0 && totalSpending >= threshold;
            })
            .map((guest) => guest.id),
        };
      }
    }
    const guests = await this.prisma.guest.findMany({
      where,
      include: {
        preference: true,
        _count: { select: { bookings: true } },
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      take: limit,
    });
    const spending =
      includeFinancials || segment === "high_value"
        ? await this.spendingByGuest(
            resortId,
            guests.map((guest) => guest.id),
          )
        : new Map<string, number>();
    const activeBookingCounts = guests.length
      ? await this.prisma.booking.groupBy({
          by: ["guestId"],
          where: {
            resortId,
            guestId: { in: guests.map((guest) => guest.id) },
            status: { in: BOOKING_HISTORY_STATUSES },
          },
          _count: { _all: true },
        })
      : [];
    const bookingCountByGuest = new Map(
      activeBookingCounts.map((row) => [row.guestId, row._count._all]),
    );
    return guests
      .map((guest) => ({
        ...guest,
        bookingCount: guest._count.bookings,
        completedBookingCount: bookingCountByGuest.get(guest.id) ?? 0,
        totalSpending: includeFinancials ? (spending.get(guest.id) ?? 0) : null,
      }))
      .filter((guest) => segment !== "high_value" || threshold !== null);
  }

  async guest(resortId: string, id: string, includeFinancials = true) {
    const guest = await this.prisma.guest.findFirst({
      where: { id, resortId, deletedAt: null, status: { not: "merged" } },
      include: {
        preference: true,
        identities: { orderBy: { createdAt: "asc" } },
        consents: { orderBy: { createdAt: "desc" }, take: 100 },
        occasions: { orderBy: { occasionDate: "asc" } },
        notes: {
          where: { status: "active" },
          include: { author: { select: { id: true, displayName: true } } },
          orderBy: { createdAt: "desc" },
        },
        bookings: {
          orderBy: { createdAt: "desc" },
          take: 100,
          include: {
            items: {
              include: {
                roomType: { select: { name: true } },
                room: { select: { roomNumber: true } },
              },
            },
            payments: includeFinancials ? { include: { refunds: true } } : false,
            reviews: { where: { deletedAt: null } },
          },
        },
        enquiries: { orderBy: { createdAt: "desc" }, take: 100 },
        notifications: { orderBy: { createdAt: "desc" }, take: 100 },
        privacyRequests: { orderBy: { requestedAt: "desc" }, take: 50 },
        otaReservations: { orderBy: { receivedAt: "desc" }, take: 100 },
        _count: { select: { bookings: true, enquiries: true, reviews: true } },
      },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    const spending = includeFinancials ? await this.spendingByGuest(resortId, [id]) : new Map();
    return {
      ...guest,
      bookings: guest.bookings.map((booking) => ({
        ...booking,
        ...(!includeFinancials ? { total: null } : {}),
      })),
      bookingCount: guest._count.bookings,
      totalSpending: includeFinancials ? (spending.get(id) ?? 0) : null,
    };
  }

  async duplicateCandidates(resortId: string) {
    const guests = await this.prisma.guest.findMany({
      where: { resortId, status: "active", deletedAt: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        phoneNormalized: true,
      },
      take: 10000,
    });
    const activeGuests = new Map(guests.map((guest) => [guest.id, guest]));
    const identities = await this.prisma.guestIdentity.findMany({
      where: { resortId },
      select: { guestId: true, kind: true, normalizedValue: true },
    });
    const groups = new Map<string, Map<string, (typeof guests)[number]>>();
    const addToGroup = (key: string, guest: (typeof guests)[number]) => {
      const group = groups.get(key) ?? new Map<string, (typeof guests)[number]>();
      group.set(guest.id, guest);
      groups.set(key, group);
    };
    for (const guest of guests) {
      const identities = [
        ...(guest.email ? [`email:${normalizeGuestEmail(guest.email)}`] : []),
        ...(guest.phoneNormalized
          ? [`phone:${guest.phoneNormalized}`]
          : guest.phone
            ? [`phone:${normalizeGuestPhone(guest.phone)}`]
            : []),
      ];
      for (const key of identities) {
        addToGroup(key, guest);
      }
    }
    for (const identity of identities) {
      const guest = activeGuests.get(identity.guestId);
      if (guest) addToGroup(`${identity.kind}:${identity.normalizedValue}`, guest);
    }
    return [...groups.entries()]
      .filter(([, matches]) => matches.size > 1)
      .map(([key, matches]) => {
        const [kind, value] = key.split(":", 2);
        return {
          kind,
          value,
          guests: [...matches.values()].map(({ id, firstName, lastName, email, phone }) => ({
            id,
            firstName,
            lastName,
            email,
            phone,
          })),
        };
      });
  }

  async createGuest(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
    includeFinancials = true,
  ) {
    const input = guestIdentity(body);
    const guest = await this.prisma.$transaction(async (tx) => {
      const created = await this.identities.upsert(tx, resortId, input, "staff");
      if (typeof body.marketingConsent === "boolean") {
        await this.setConsent(tx, resortId, created.id, body.marketingConsent, "staff", null);
      }
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "guest.created_or_matched",
          entityType: "guest",
          entityId: created.id,
          afterData: { source: "staff" },
        },
      });
      return created;
    });
    return this.guest(resortId, guest.id, includeFinancials);
  }

  async updateGuest(
    resortId: string,
    guestId: string,
    actorId: string,
    body: Record<string, unknown>,
    includeFinancials = true,
  ) {
    const existing = await this.prisma.guest.findFirst({
      where: { id: guestId, resortId, deletedAt: null, status: { not: "merged" } },
    });
    if (!existing) throw new NotFoundException("Guest not found");
    const identityPatch: Record<string, unknown> = {};
    for (const field of [
      "firstName",
      "lastName",
      "email",
      "phone",
      "country",
      "preferredLanguage",
      "guestType",
    ]) {
      if (body[field] !== undefined) identityPatch[field] = body[field];
    }
    let updated = existing;
    if (Object.keys(identityPatch).length) {
      const input = guestIdentity({
        firstName: identityPatch.firstName ?? existing.firstName,
        lastName: identityPatch.lastName ?? existing.lastName,
        email: identityPatch.email !== undefined ? identityPatch.email : existing.email,
        phone: identityPatch.phone !== undefined ? identityPatch.phone : existing.phone,
        country: identityPatch.country ?? existing.country,
        preferredLanguage: identityPatch.preferredLanguage ?? existing.preferredLanguage,
        guestType: identityPatch.guestType ?? existing.guestType,
      });
      input.guestId = guestId;
      if (body.email !== undefined) {
        input.emailProvided = true;
        if (body.email === null || body.email === "") input.email = null;
      }
      if (body.phone !== undefined) {
        input.phoneProvided = true;
        if (body.phone === null || body.phone === "") input.phone = null;
      }
      updated = await this.prisma.$transaction(async (tx) => {
        const changed = await this.identities.upsert(
          tx,
          resortId,
          input,
          existing.source ?? "staff",
        );
        if (changed.id !== existing.id) {
          throw new ConflictException(
            "The supplied contact details belong to another guest profile",
          );
        }
        await this.updatePreferences(tx, resortId, guestId, body);
        if (typeof body.isVip === "boolean") {
          await tx.guest.update({ where: { id: guestId }, data: { isVip: body.isVip } });
        }
        if (typeof body.marketingConsent === "boolean") {
          await this.setConsent(tx, resortId, guestId, body.marketingConsent, "staff", null);
        }
        await tx.auditLog.create({
          data: {
            resortId,
            actorUserId: actorId,
            action: "guest.profile.updated",
            entityType: "guest",
            entityId: guestId,
            beforeData: { fields: Object.keys(identityPatch) },
            afterData: {
              fields: [
                ...Object.keys(identityPatch),
                ...(typeof body.isVip === "boolean" ? ["isVip"] : []),
                ...(typeof body.marketingConsent === "boolean" ? ["marketingConsent"] : []),
                ...(body.preferences !== undefined ? ["preferences"] : []),
              ],
            },
          },
        });
        return changed;
      });
    } else if (
      typeof body.isVip === "boolean" ||
      typeof body.marketingConsent === "boolean" ||
      body.preferences !== undefined ||
      body.preferredChannel !== undefined ||
      body.communicationNotes !== undefined
    ) {
      updated = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.guest.update({
          where: { id: guestId },
          data: typeof body.isVip === "boolean" ? { isVip: body.isVip } : {},
        });
        if (typeof body.marketingConsent === "boolean") {
          await this.setConsent(tx, resortId, guestId, body.marketingConsent, "staff", null);
        }
        await this.updatePreferences(tx, resortId, guestId, body);
        await tx.auditLog.create({
          data: {
            resortId,
            actorUserId: actorId,
            action: "guest.profile.updated",
            entityType: "guest",
            entityId: guestId,
            afterData: {
              fields: [
                ...(typeof body.isVip === "boolean" ? ["isVip"] : []),
                ...(typeof body.marketingConsent === "boolean" ? ["marketingConsent"] : []),
                ...(body.preferences !== undefined ? ["preferences"] : []),
                ...(body.preferredChannel !== undefined ? ["preferredChannel"] : []),
                ...(body.communicationNotes !== undefined ? ["communicationNotes"] : []),
              ],
            },
          },
        });
        return changed;
      });
    }
    return this.guest(resortId, updated.id, includeFinancials);
  }

  async archiveGuest(resortId: string, guestId: string, actorId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.guest.updateMany({
        where: { id: guestId, resortId, deletedAt: null, status: { not: "merged" } },
        data: { status: "archived", deletedAt: new Date() },
      });
      if (!updated.count) throw new NotFoundException("Guest not found");
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "guest.profile.archived",
          entityType: "guest",
          entityId: guestId,
          afterData: { status: "archived" },
        },
      });
    });
    return result;
  }

  async mergeGuests(
    resortId: string,
    sourceId: string,
    targetId: string,
    actorId: string,
    includeFinancials = true,
  ) {
    if (sourceId === targetId) throw new BadRequestException("Choose two different guest profiles");
    await this.prisma.$transaction(async (tx) => {
      const [source, target] = await Promise.all([
        tx.guest.findFirst({ where: { id: sourceId, resortId, deletedAt: null } }),
        tx.guest.findFirst({ where: { id: targetId, resortId, deletedAt: null } }),
      ]);
      if (!source || !target) throw new NotFoundException("Guest profile not found");
      if (source.userId && target.userId && source.userId !== target.userId) {
        throw new ConflictException(
          "Guest accounts cannot be merged until their accounts are reconciled",
        );
      }
      const [
        sourcePreference,
        targetPreference,
        sourceIdentities,
        targetIdentities,
        latestConsent,
      ] = await Promise.all([
        tx.guestPreference.findUnique({ where: { guestId: sourceId } }),
        tx.guestPreference.findUnique({ where: { guestId: targetId } }),
        tx.guestIdentity.findMany({ where: { resortId, guestId: sourceId } }),
        tx.guestIdentity.findMany({ where: { resortId, guestId: targetId } }),
        tx.guestConsent.findFirst({
          where: { resortId, guestId: { in: [sourceId, targetId] }, purpose: "marketing" },
          orderBy: { createdAt: "desc" },
        }),
      ]);
      const targetIdentityKeys = new Set(
        targetIdentities.map((identity) => `${identity.kind}:${identity.normalizedValue}`),
      );
      for (const identity of sourceIdentities) {
        if (!targetIdentityKeys.has(`${identity.kind}:${identity.normalizedValue}`)) {
          await tx.guestIdentity.update({
            where: { id: identity.id },
            data: { guestId: targetId },
          });
          targetIdentityKeys.add(`${identity.kind}:${identity.normalizedValue}`);
        } else {
          await tx.guestIdentity.delete({ where: { id: identity.id } });
        }
      }
      const sourceContacts = [
        ...(source.email
          ? [
              {
                kind: "email",
                normalizedValue: normalizeGuestEmail(source.email),
                displayValue: source.email,
              },
            ]
          : []),
        ...(source.phone
          ? [
              {
                kind: "phone",
                normalizedValue: source.phoneNormalized || normalizeGuestPhone(source.phone),
                displayValue: source.phone,
              },
            ]
          : []),
      ];
      for (const identity of sourceContacts) {
        const key = `${identity.kind}:${identity.normalizedValue}`;
        if (!identity.normalizedValue || targetIdentityKeys.has(key)) continue;
        const existingIdentity = await tx.guestIdentity.findUnique({
          where: {
            resortId_kind_normalizedValue: {
              resortId,
              kind: identity.kind,
              normalizedValue: identity.normalizedValue,
            },
          },
        });
        if (!existingIdentity) {
          await tx.guestIdentity.create({
            data: { resortId, guestId: targetId, source: "merge", ...identity },
          });
          targetIdentityKeys.add(key);
        } else if (existingIdentity.guestId === sourceId) {
          await tx.guestIdentity.update({
            where: { id: existingIdentity.id },
            data: { guestId: targetId },
          });
          targetIdentityKeys.add(key);
        }
      }
      await Promise.all([
        tx.booking.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.bookingGuest.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.serviceRequest.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.enquiry.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.review.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.notification.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.guestConsent.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.guestCommunicationConsent.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.guestOccasion.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.guestPrivacyRequest.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.oTAReservation.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
        tx.guestNote.updateMany({
          where: { resortId, guestId: sourceId },
          data: { guestId: targetId },
        }),
      ]);
      if (sourcePreference || targetPreference) {
        const newer =
          !targetPreference ||
          (sourcePreference && sourcePreference.updatedAt > targetPreference.updatedAt)
            ? sourcePreference
            : targetPreference;
        await tx.guestPreference.upsert({
          where: { guestId: targetId },
          create: {
            resortId,
            guestId: targetId,
            marketingConsent: latestConsent?.granted ?? newer?.marketingConsent ?? false,
            preferredChannel: newer?.preferredChannel ?? "email",
            communicationNotes: newer?.communicationNotes ?? null,
            preferences: newer?.preferences ?? {},
          },
          update: {
            marketingConsent: latestConsent?.granted ?? newer?.marketingConsent ?? false,
            preferredChannel: newer?.preferredChannel ?? "email",
            communicationNotes: newer?.communicationNotes ?? null,
            preferences: newer?.preferences ?? {},
          },
        });
        await tx.guestPreference.deleteMany({ where: { guestId: sourceId } });
      }
      await tx.guest.update({
        where: { id: sourceId },
        data: {
          userId: null,
          email: null,
          phone: null,
          phoneNormalized: null,
          status: "merged",
          mergedIntoGuestId: targetId,
          deletedAt: new Date(),
        },
      });
      await tx.guest.update({
        where: { id: targetId },
        data: {
          userId: target.userId ?? source.userId,
          email: target.email ?? source.email,
          phone: target.phone ?? source.phone,
          phoneNormalized: target.phoneNormalized ?? source.phoneNormalized,
          country: target.country ?? source.country,
          preferredLanguage: target.preferredLanguage ?? source.preferredLanguage,
          isVip: source.isVip || target.isVip,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "guest.profiles.merged",
          entityType: "guest",
          entityId: targetId,
          beforeData: { sourceGuestId: sourceId, targetGuestId: targetId },
          afterData: { mergedGuestId: sourceId },
        },
      });
    });
    return this.guest(resortId, targetId, includeFinancials);
  }

  async addNote(resortId: string, guestId: string, actorId: string, noteValue: unknown) {
    await this.requireGuest(resortId, guestId);
    return this.prisma.guestNote.create({
      data: { resortId, guestId, authorId: actorId, note: text(noteValue, "Note", 4000) },
      include: { author: { select: { id: true, displayName: true } } },
    });
  }

  async addOccasion(resortId: string, guestId: string, body: Record<string, unknown>) {
    await this.requireGuest(resortId, guestId);
    const dateText = text(body.occasionDate, "Occasion date", 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
      throw new BadRequestException("Occasion date must be in YYYY-MM-DD format");
    }
    const date = new Date(`${dateText}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dateText) {
      throw new BadRequestException("Occasion date is invalid");
    }
    return this.prisma.guestOccasion.create({
      data: {
        resortId,
        guestId,
        occasionType: text(body.occasionType, "Occasion type", 60),
        occasionDate: date,
        isAnnual: body.isAnnual === true,
        notes: optionalText(body.notes, "Occasion notes", 500),
      },
    });
  }

  async attachOtaReservationGuest(
    resortId: string,
    reservationId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const input = guestIdentity(body);
    return this.prisma.$transaction(async (tx) => {
      const reservation = await tx.oTAReservation.findFirst({
        where: { id: reservationId, resortId },
        select: { id: true },
      });
      if (!reservation) throw new NotFoundException("OTA reservation not found");
      const guest = await this.identities.upsert(tx, resortId, input, "ota_reservation");
      await tx.oTAReservation.update({
        where: { id: reservation.id },
        data: { guestId: guest.id },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "guest.ota_reservation.linked",
          entityType: "ota_reservation",
          entityId: reservation.id,
          afterData: { guestId: guest.id },
        },
      });
      return { reservationId: reservation.id, guestId: guest.id };
    });
  }

  async enquiries(resortId: string, status?: string) {
    const normalizedStatus = optionalText(status, "Enquiry status", 30);
    return this.prisma.enquiry.findMany({
      where: {
        resortId,
        ...(normalizedStatus ? { status: normalizedStatus } : {}),
      },
      include: {
        guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async updateEnquiry(
    resortId: string,
    enquiryId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const status = optionalText(body.status, "Status", 30);
    if (status && !["new", "in_progress", "converted", "closed", "spam"].includes(status)) {
      throw new BadRequestException("Unsupported enquiry status");
    }
    const result = await this.prisma.enquiry.updateMany({
      where: { id: enquiryId, resortId },
      data: {
        ...(status ? { status } : {}),
        ...(body.subject !== undefined ? { subject: text(body.subject, "Subject", 180) } : {}),
        ...(body.message !== undefined ? { message: text(body.message, "Message", 5000) } : {}),
      },
    });
    if (!result.count) throw new NotFoundException("Enquiry not found");
    await this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action: "guest.enquiry.updated",
        entityType: "enquiry",
        entityId: enquiryId,
        afterData: { status: status ?? "unchanged" },
      },
    });
    return this.prisma.enquiry.findFirst({ where: { id: enquiryId, resortId } });
  }

  async createPublicEnquiry(host: string | undefined, body: Record<string, unknown>) {
    const resortSlug = optionalText(body.resortSlug, "Resort", 100);
    const domainHost = host?.toLowerCase().split(":")[0];
    let resort =
      domainHost && !["localhost", "127.0.0.1"].includes(domainHost)
        ? await this.prisma.resortDomain
            .findFirst({
              where: { domain: domainHost, status: "verified", deletedAt: null },
              include: { resort: true },
            })
            .then((domain) =>
              domain?.resort.status === "active" && !domain.resort.deletedAt ? domain.resort : null,
            )
        : null;
    if (!resort && resortSlug) {
      resort = await this.prisma.resort.findFirst({
        where: { slug: resortSlug, status: "active", deletedAt: null },
      });
    }
    if (!resort) throw new NotFoundException("Resort website not found");
    const input = guestIdentity(body);
    if (!input.email) throw new BadRequestException("A valid email is required");
    const subject = optionalText(body.subject, "Subject", 180) ?? "Website enquiry";
    const message = text(body.message, "Message", 5000);
    return this.prisma.$transaction(async (tx) => {
      const guest = await this.identities.upsert(tx, resort.id, input, "website_enquiry");
      if (body.marketingConsent === true) {
        await this.setConsent(tx, resort.id, guest.id, true, "website_enquiry", null);
      }
      const enquiry = await tx.enquiry.create({
        data: {
          resortId: resort.id,
          guestId: guest.id,
          source: "website",
          subject,
          message,
          contactEmail: input.email,
          contactPhone: input.phone ?? null,
        },
      });
      return { id: enquiry.id, status: enquiry.status, message: "Your enquiry has been sent." };
    });
  }

  async exportGuests(resortId: string, includeFinancials = true) {
    const guests = await this.prisma.guest.findMany({
      where: { resortId, deletedAt: null, status: { not: "merged" } },
      include: { preference: true, _count: { select: { bookings: true } } },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });
    const spending = await this.spendingByGuest(
      resortId,
      guests.map((guest) => guest.id),
    );
    const header = [
      "First name",
      "Last name",
      "Email",
      "Phone",
      "Country",
      "Preferred language",
      "Guest type",
      "VIP",
      "Marketing consent",
      "Bookings",
      "Net spending",
    ];
    const rows = guests.map((guest) =>
      [
        guest.firstName,
        guest.lastName,
        guest.email,
        guest.phone,
        guest.country,
        guest.preferredLanguage,
        guest.guestType,
        guest.isVip,
        guest.preference?.marketingConsent ?? false,
        guest._count.bookings,
        includeFinancials ? (spending.get(guest.id) ?? 0) : "",
      ]
        .map(csvCell)
        .join(","),
    );
    return [header.map(csvCell).join(","), ...rows].join("\r\n");
  }

  async crmSettings(resortId: string) {
    const [settings, resort] = await Promise.all([
      this.prisma.guestCRMSettings.findUnique({ where: { resortId } }),
      this.prisma.resort.findFirst({ where: { id: resortId }, select: { country: true } }),
    ]);
    return {
      ...(settings ?? { inactiveDays: 365, highValueSpendThreshold: null }),
      country: resort?.country ?? null,
      retentionEnabled: Boolean(
        settings?.profileRetentionDays ||
        settings?.enquiryRetentionDays ||
        settings?.communicationRetentionDays,
      ),
    };
  }

  async updateCrmSettings(resortId: string, actorId: string, body: Record<string, unknown>) {
    const data: Prisma.GuestCRMSettingsUncheckedCreateInput = { resortId };
    if (body.inactiveDays !== undefined) {
      const days = Number(body.inactiveDays);
      if (!Number.isInteger(days) || days < 1 || days > 36500) {
        throw new BadRequestException("Inactive days must be between 1 and 36500");
      }
      data.inactiveDays = days;
    }
    if (body.highValueSpendThreshold !== undefined) {
      if (body.highValueSpendThreshold === null || body.highValueSpendThreshold === "") {
        data.highValueSpendThreshold = null;
      } else {
        const threshold = Number(body.highValueSpendThreshold);
        if (!Number.isFinite(threshold) || threshold < 0) {
          throw new BadRequestException("High-value spend threshold must not be negative");
        }
        data.highValueSpendThreshold = new Prisma.Decimal(threshold);
      }
    }
    for (const [field, label] of [
      ["profileRetentionDays", "Profile retention days"],
      ["enquiryRetentionDays", "Enquiry retention days"],
      ["communicationRetentionDays", "Communication retention days"],
    ] as const) {
      const days = optionalDays(body[field], label);
      if (days !== undefined) data[field] = days;
    }
    if (body.country !== undefined) {
      const country = optionalText(body.country, "Resort country", 100) ?? null;
      await this.prisma.resort.update({ where: { id: resortId }, data: { country } });
    }
    const settings = await this.prisma.guestCRMSettings.upsert({
      where: { resortId },
      create: data,
      update: Object.fromEntries(Object.entries(data).filter(([key]) => key !== "resortId")),
    });
    await this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action: "guest.crm_settings.updated",
        entityType: "guest_crm_settings",
        entityId: settings.id,
        afterData: {
          retentionConfigured: Boolean(
            settings.profileRetentionDays ||
            settings.enquiryRetentionDays ||
            settings.communicationRetentionDays,
          ),
        },
      },
    });
    return this.crmSettings(resortId);
  }

  async listPrivacyRequests(resortId: string) {
    return this.prisma.guestPrivacyRequest.findMany({
      where: { resortId },
      include: { guest: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { requestedAt: "desc" },
      take: 200,
    });
  }

  async createPrivacyRequestForGuest(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const guestId = text(body.guestId, "Guest", 64);
    const requestType = text(body.requestType, "Request type", 20);
    if (!["access", "deletion"].includes(requestType)) {
      throw new BadRequestException("Request type must be access or deletion");
    }
    await this.requireGuest(resortId, guestId);
    const request = await this.prisma.guestPrivacyRequest.create({
      data: { resortId, guestId, requestType },
    });
    await this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action: "guest.privacy_request.created_by_staff",
        entityType: "guest_privacy_request",
        entityId: request.id,
        afterData: { requestType, guestId },
      },
    });
    return request;
  }

  async updatePrivacyRequest(
    resortId: string,
    requestId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    const status = text(body.status, "Request status", 30);
    if (!["in_review", "completed", "rejected"].includes(status)) {
      throw new BadRequestException("Request status must be in_review, completed or rejected");
    }
    const resolutionNotes = optionalText(body.resolutionNotes, "Resolution notes", 2000);
    const result = await this.prisma.$transaction(async (tx) => {
      const request = await tx.guestPrivacyRequest.findFirst({
        where: { id: requestId, resortId },
      });
      if (!request) throw new NotFoundException("Privacy request not found");
      if (request.status === "completed" || request.status === "rejected") {
        throw new ConflictException("This privacy request has already been resolved");
      }
      if (status === "completed" && request.requestType === "deletion" && request.guestId) {
        await this.anonymizeGuest(tx, resortId, request.guestId);
      }
      const updated = await tx.guestPrivacyRequest.update({
        where: { id: requestId },
        data: {
          status,
          resolutionNotes: resolutionNotes ?? null,
          resolvedAt: status === "completed" || status === "rejected" ? new Date() : null,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: `guest.privacy_request.${status}`,
          entityType: "guest_privacy_request",
          entityId: requestId,
          afterData: { requestType: request.requestType, status },
        },
      });
      return updated;
    });
    return result;
  }

  async ownPrivacyRequests(resortId: string, userId: string) {
    const guest = await this.prisma.guest.findFirst({
      where: { resortId, userId, status: "active", deletedAt: null },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest profile not found");
    return this.prisma.guestPrivacyRequest.findMany({
      where: { resortId, guestId: guest.id },
      orderBy: { requestedAt: "desc" },
    });
  }

  async createOwnPrivacyRequest(resortId: string, userId: string, requestTypeValue: unknown) {
    const requestType = text(requestTypeValue, "Request type", 20);
    if (!["access", "deletion"].includes(requestType)) {
      throw new BadRequestException("Request type must be access or deletion");
    }
    const guest = await this.prisma.guest.findFirst({
      where: { resortId, userId, status: "active", deletedAt: null },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest profile not found");
    if (requestType === "deletion") {
      const existing = await this.prisma.guestPrivacyRequest.findFirst({
        where: {
          resortId,
          guestId: guest.id,
          requestType,
          status: { in: ["pending", "in_review"] },
        },
      });
      if (existing) return existing;
    }
    return this.prisma.guestPrivacyRequest.create({
      data: { resortId, guestId: guest.id, requestType },
    });
  }

  async ownDataExport(resortId: string, userId: string) {
    const guest = await this.prisma.guest.findFirst({
      where: { resortId, userId, status: "active", deletedAt: null },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest profile not found");
    await this.prisma.guestPrivacyRequest.create({
      data: {
        resortId,
        guestId: guest.id,
        requestType: "access",
        status: "completed",
        resolvedAt: new Date(),
      },
    });
    return this.guest(resortId, guest.id);
  }

  async applyRetentionPolicies() {
    const settings = await this.prisma.guestCRMSettings.findMany({
      where: {
        OR: [
          { profileRetentionDays: { not: null } },
          { enquiryRetentionDays: { not: null } },
          { communicationRetentionDays: { not: null } },
        ],
      },
    });
    let redactedRecords = 0;
    for (const policy of settings) {
      if (policy.profileRetentionDays) {
        const cutoff = new Date(Date.now() - policy.profileRetentionDays * 86400000);
        const guests = await this.prisma.guest.findMany({
          where: {
            resortId: policy.resortId,
            status: "active",
            deletedAt: null,
            updatedAt: { lt: cutoff },
            privacyRequests: {
              none: { requestType: "deletion", status: { in: ["pending", "in_review"] } },
            },
          },
          select: { id: true },
          take: 500,
        });
        for (const guest of guests) {
          await this.prisma.$transaction((tx) =>
            this.anonymizeGuest(tx, policy.resortId, guest.id),
          );
          redactedRecords += 1;
        }
      }
      if (policy.enquiryRetentionDays) {
        const result = await this.prisma.enquiry.updateMany({
          where: {
            resortId: policy.resortId,
            createdAt: { lt: new Date(Date.now() - policy.enquiryRetentionDays * 86400000) },
            message: { not: "[Redacted under configured retention policy]" },
          },
          data: {
            guestId: null,
            subject: "Retained enquiry record",
            message: "[Redacted under configured retention policy]",
            contactEmail: null,
            contactPhone: null,
          },
        });
        redactedRecords += result.count;
      }
      if (policy.communicationRetentionDays) {
        const result = await this.prisma.notification.updateMany({
          where: {
            resortId: policy.resortId,
            createdAt: { lt: new Date(Date.now() - policy.communicationRetentionDays * 86400000) },
            body: { not: "[Redacted under configured retention policy]" },
          },
          data: {
            subject: null,
            body: "[Redacted under configured retention policy]",
            payload: Prisma.DbNull,
            recipient: null,
            lastError: null,
          },
        });
        redactedRecords += result.count;
      }
    }
    return redactedRecords;
  }

  private async spendingByGuest(resortId: string, guestIds: string[]) {
    if (!guestIds.length) return new Map<string, number>();
    const payments = await this.prisma.payment.findMany({
      where: {
        resortId,
        status: { in: SETTLED_PAYMENT_STATUSES },
        booking: { guestId: { in: guestIds } },
      },
      select: {
        amount: true,
        booking: { select: { guestId: true } },
        refunds: {
          where: { status: { in: REFUNDED_STATUSES } },
          select: { amount: true },
        },
      },
    });
    const totals = new Map<string, number>();
    for (const payment of payments) {
      const guestId = payment.booking.guestId;
      const amount =
        numberValue(payment.amount) -
        payment.refunds.reduce((sum, refund) => sum + numberValue(refund.amount), 0);
      totals.set(guestId, (totals.get(guestId) ?? 0) + Math.max(amount, 0));
    }
    return totals;
  }

  private async requireGuest(resortId: string, guestId: string) {
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, resortId, deletedAt: null, status: { not: "merged" } },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    return guest;
  }

  private async setConsent(
    tx: Prisma.TransactionClient,
    resortId: string,
    guestId: string,
    granted: boolean,
    source: string,
    noticeVersion: string | null,
  ) {
    await tx.guestConsent.create({
      data: { resortId, guestId, purpose: "marketing", granted, source, noticeVersion },
    });
    await tx.guestPreference.upsert({
      where: { guestId },
      create: {
        resortId,
        guestId,
        marketingConsent: granted,
        preferredChannel: "email",
        preferences: {},
      },
      update: { marketingConsent: granted },
    });
  }

  private async updatePreferences(
    tx: Prisma.TransactionClient,
    resortId: string,
    guestId: string,
    body: Record<string, unknown>,
  ) {
    const data: Prisma.GuestPreferenceUncheckedUpdateInput = {};
    if (body.preferences !== undefined)
      data.preferences = jsonObject(body.preferences, "Preferences");
    if (body.communicationNotes !== undefined) {
      data.communicationNotes =
        optionalText(body.communicationNotes, "Communication notes", 2000) ?? null;
    }
    if (body.preferredChannel !== undefined) {
      const channel = text(body.preferredChannel, "Preferred channel", 30).toLowerCase();
      if (!["email", "sms", "whatsapp", "phone"].includes(channel)) {
        throw new BadRequestException("Preferred channel must be email, SMS, WhatsApp or phone");
      }
      data.preferredChannel = channel;
    }
    if (!Object.keys(data).length) return;
    await tx.guestPreference.upsert({
      where: { guestId },
      create: {
        resortId,
        guestId,
        marketingConsent: false,
        preferredChannel:
          typeof data.preferredChannel === "string" ? data.preferredChannel : "email",
        communicationNotes:
          typeof data.communicationNotes === "string" ? data.communicationNotes : null,
        preferences:
          data.preferences && typeof data.preferences === "object"
            ? (data.preferences as Prisma.InputJsonObject)
            : {},
      },
      update: data,
    });
  }

  private async anonymizeGuest(tx: Prisma.TransactionClient, resortId: string, guestId: string) {
    const guest = await tx.guest.findFirst({
      where: { id: guestId, resortId, deletedAt: null },
      select: { id: true, userId: true },
    });
    if (!guest) return;
    await tx.guest.update({
      where: { id: guestId },
      data: {
        firstName: "[Deleted]",
        lastName: "Guest",
        email: null,
        phone: null,
        phoneNormalized: null,
        country: null,
        preferredLanguage: null,
        guestType: "individual",
        isVip: false,
        source: null,
        status: "anonymized",
        userId: null,
        deletedAt: new Date(),
      },
    });
    await Promise.all([
      tx.bookingGuest.updateMany({
        where: { resortId, guestId },
        data: { firstName: "[Deleted]", lastName: "Guest", email: null, phone: null },
      }),
      tx.guestNote.updateMany({
        where: { resortId, guestId },
        data: { note: "[Redacted under approved privacy request]", status: "archived" },
      }),
      tx.guestPreference.updateMany({
        where: { resortId, guestId },
        data: { marketingConsent: false, communicationNotes: null, preferences: {} },
      }),
      tx.guestIdentity.deleteMany({ where: { resortId, guestId } }),
      tx.guestOccasion.deleteMany({ where: { resortId, guestId } }),
      tx.enquiry.updateMany({
        where: { resortId, guestId },
        data: {
          guestId: null,
          subject: "Retained enquiry record",
          message: "[Redacted under approved privacy request]",
          contactEmail: null,
          contactPhone: null,
        },
      }),
      tx.notification.updateMany({
        where: { resortId, guestId },
        data: {
          guestId: null,
          subject: null,
          body: "[Redacted under approved privacy request]",
          payload: Prisma.DbNull,
          recipient: null,
          lastError: null,
        },
      }),
      tx.review.updateMany({
        where: { resortId, guestId },
        data: { guestId: null, comment: null },
      }),
      tx.oTAReservation.updateMany({
        where: { resortId, guestId },
        data: { guestId: null, payload: {} },
      }),
      guest.userId
        ? tx.userSession.updateMany({
            where: { userId: guest.userId, resortId, scope: "guest", status: "active" },
            data: { status: "revoked", revokedAt: new Date() },
          })
        : Promise.resolve({ count: 0 }),
    ]);
    if (guest.userId) {
      const user = await tx.user.findFirst({
        where: { id: guest.userId },
        include: {
          staff: { where: { status: "active" }, select: { id: true } },
          platformRoles: { where: { status: "active" }, select: { id: true } },
          guests: { where: { status: "active", deletedAt: null }, select: { id: true } },
        },
      });
      if (user && !user.staff.length && !user.platformRoles.length && !user.guests.length) {
        await tx.userSession.updateMany({
          where: { userId: guest.userId, scope: "guest", status: "active" },
          data: { status: "revoked", revokedAt: new Date() },
        });
        await tx.user.update({
          where: { id: user.id },
          data: {
            email: `deleted+${randomUUID()}@invalid.example`,
            displayName: null,
            status: "disabled",
            deletedAt: new Date(),
          },
        });
      }
    }
    await tx.auditLog.create({
      data: {
        resortId,
        action: "guest.profile.anonymized",
        entityType: "guest",
        entityId: guestId,
        afterData: { identityRedacted: true },
      },
    });
  }
}
