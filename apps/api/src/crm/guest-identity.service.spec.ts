import { ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { GuestIdentityService } from "./guest-identity.service";

describe("GuestIdentityService", () => {
  const service = new GuestIdentityService();

  it("normalizes contact details before saving a resort-scoped guest and identities", async () => {
    const guest = { id: "guest-1", status: "active", deletedAt: null };
    const tx = {
      guest: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue(guest),
      },
      guestIdentity: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({}),
      },
    } as unknown as Prisma.TransactionClient;

    await service.upsert(
      tx,
      "resort-a",
      {
        firstName: "Ada",
        lastName: "Lovelace",
        email: " ADA@EXAMPLE.COM ",
        phone: "+1 (555) 010-0200",
      },
      "direct_booking",
    );

    expect(tx.guest.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId_email: { resortId: "resort-a", email: "ada@example.com" } },
        create: expect.objectContaining({
          resortId: "resort-a",
          email: "ada@example.com",
          phoneNormalized: "+15550100200",
          source: "direct_booking",
        }),
      }),
    );
    expect(tx.guestIdentity.upsert).toHaveBeenCalledTimes(2);
  });

  it("rejects email and phone matches that point to different resort profiles", async () => {
    const tx = {
      guest: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: "email-guest", status: "active", deletedAt: null }])
          .mockResolvedValueOnce([{ id: "phone-guest", status: "active", deletedAt: null }]),
        upsert: jest.fn(),
      },
      guestIdentity: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
    } as unknown as Prisma.TransactionClient;

    await expect(
      service.upsert(
        tx,
        "resort-a",
        {
          firstName: "Ada",
          lastName: "Lovelace",
          email: "ada@example.com",
          phone: "+15550100200",
        },
        "direct_booking",
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.guest.upsert).not.toHaveBeenCalled();
  });
});
