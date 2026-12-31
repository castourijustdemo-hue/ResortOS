import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";

export type GuestIdentityInput = {
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  country?: string | null;
  preferredLanguage?: string | null;
  guestType?: string;
  guestId?: string;
  emailProvided?: boolean;
  phoneProvided?: boolean;
};

export function normalizeGuestEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeGuestPhone(value: string): string {
  return value
    .trim()
    .replace(/[^\d+]/g, "")
    .replace(/(?!^)\+/g, "");
}

@Injectable()
export class GuestIdentityService {
  async upsert(
    tx: Prisma.TransactionClient,
    resortId: string,
    input: GuestIdentityInput,
    source: string,
  ) {
    const email = input.email?.trim() ? normalizeGuestEmail(input.email) : null;
    const phone = input.phone?.trim() ? input.phone.trim() : null;
    const normalizedPhoneValue = phone ? normalizeGuestPhone(phone) : "";
    const normalizedPhone = normalizedPhoneValue || null;
    const candidateIds = new Set<string>();
    if (input.guestId) {
      const owner = await tx.guest.findFirst({
        where: {
          id: input.guestId,
          resortId,
          status: { not: "merged" },
          deletedAt: null,
        },
        select: { id: true },
      });
      if (owner) candidateIds.add(owner.id);
    }

    if (email) {
      const emailMatches = await tx.guest.findMany({
        where: { resortId, email: { equals: email, mode: "insensitive" } },
        select: { id: true, status: true, deletedAt: true },
      });
      for (const guest of emailMatches) {
        if (guest.status === "active" && !guest.deletedAt) candidateIds.add(guest.id);
      }
      const aliases = await tx.guestIdentity.findMany({
        where: { resortId, kind: "email", normalizedValue: email },
        include: { guest: { select: { id: true, status: true, deletedAt: true } } },
      });
      for (const alias of aliases) {
        if (alias.guest.status === "active" && !alias.guest.deletedAt) {
          candidateIds.add(alias.guest.id);
        }
      }
    }

    if (normalizedPhone) {
      const phoneMatches = await tx.guest.findMany({
        where: { resortId, phoneNormalized: normalizedPhone },
        select: { id: true, status: true, deletedAt: true },
      });
      for (const guest of phoneMatches) {
        if (guest.status === "active" && !guest.deletedAt) {
          candidateIds.add(guest.id);
        }
      }
      const aliases = await tx.guestIdentity.findMany({
        where: { resortId, kind: "phone", normalizedValue: normalizedPhone },
        include: { guest: { select: { id: true, status: true, deletedAt: true } } },
      });
      for (const alias of aliases) {
        if (alias.guest.status === "active" && !alias.guest.deletedAt) {
          candidateIds.add(alias.guest.id);
        }
      }
    }

    if (candidateIds.size > 1) {
      throw new ConflictException(
        "The supplied email and phone match different guest profiles. Resolve the duplicate profiles first.",
      );
    }

    const existingId = [...candidateIds][0];
    let guest;
    if (existingId) {
      guest = await tx.guest.update({
        where: { id: existingId },
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          ...(input.country ? { country: input.country } : {}),
          ...(input.preferredLanguage ? { preferredLanguage: input.preferredLanguage } : {}),
          ...(input.guestType ? { guestType: input.guestType } : {}),
          ...(email ? { email } : input.emailProvided ? { email: null } : {}),
          ...(phone
            ? { phone, phoneNormalized: normalizedPhone }
            : input.phoneProvided
              ? { phone: null, phoneNormalized: null }
              : {}),
          updatedAt: new Date(),
        },
      });
    } else if (email) {
      guest = await tx.guest.upsert({
        where: { resortId_email: { resortId, email } },
        create: {
          resortId,
          firstName: input.firstName,
          lastName: input.lastName,
          email,
          phone,
          phoneNormalized: normalizedPhone,
          country: input.country ?? null,
          preferredLanguage: input.preferredLanguage ?? null,
          guestType: input.guestType ?? "individual",
          source,
        },
        update: {
          firstName: input.firstName,
          lastName: input.lastName,
          ...(phone ? { phone } : {}),
          ...(normalizedPhone ? { phoneNormalized: normalizedPhone } : {}),
          ...(input.country ? { country: input.country } : {}),
          ...(input.preferredLanguage ? { preferredLanguage: input.preferredLanguage } : {}),
        },
      });
      if (guest.status !== "active" || guest.deletedAt) {
        guest = await tx.guest.update({
          where: { id: guest.id },
          data: { status: "active", deletedAt: null },
        });
      }
    } else {
      guest = await tx.guest.create({
        data: {
          resortId,
          firstName: input.firstName,
          lastName: input.lastName,
          email: null,
          phone,
          phoneNormalized: normalizedPhone,
          country: input.country ?? null,
          preferredLanguage: input.preferredLanguage ?? null,
          guestType: input.guestType ?? "individual",
          source,
        },
      });
    }

    for (const identity of [
      ...(email ? [{ kind: "email", normalizedValue: email, displayValue: email }] : []),
      ...(normalizedPhone && phone
        ? [{ kind: "phone", normalizedValue: normalizedPhone, displayValue: phone }]
        : []),
    ]) {
      await tx.guestIdentity.upsert({
        where: {
          resortId_kind_normalizedValue: {
            resortId,
            kind: identity.kind,
            normalizedValue: identity.normalizedValue,
          },
        },
        create: { resortId, guestId: guest.id, source, ...identity },
        update: { guestId: guest.id, displayValue: identity.displayValue },
      });
    }

    return guest;
  }
}
