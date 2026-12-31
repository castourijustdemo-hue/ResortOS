const crypto = require("node:crypto");
const { PrismaClient } = require("@prisma/client");

require("dotenv").config({ path: "apps/api/.env" });

const password = process.env.SEED_PASSWORD;
if (!password) {
  throw new Error("SEED_PASSWORD is required to seed development data");
}

const prisma = new PrismaClient();

const ids = {
  roleOwner: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeef",
  roleGuest: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  resortA: "11111111-1111-4111-8111-111111111111",
  resortB: "22222222-2222-4222-8222-222222222222",
  userA: "d1111111-1111-4111-8111-111111111111",
  userB: "d2222222-2222-4222-8222-222222222222",
  platformAdmin: "d3333333-3333-4333-8333-333333333333",
  platformSupport: "d4444444-4444-4444-8444-444444444444",
  guestA: "d5555555-5555-4555-8555-555555555555",
  guestB: "d6666666-6666-4666-8666-666666666666",
};

const additionalRoomTypes = [
  {
    name: "Deluxe Garden Room",
    code: "DLX",
    description: "A generous garden-facing room with a quiet sitting area.",
    baseOccupancy: 2,
    maxOccupancy: 3,
    bedConfiguration: "1 queen bed and 1 sofa bed",
    priceIncrease: 45,
    imageUrls: {
      A: "https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1200&q=80",
      B: "https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?auto=format&fit=crop&w=1200&q=80",
    },
  },
  {
    name: "Ocean View Suite",
    code: "OCEAN",
    description: "A bright suite with a separate lounge and a view toward the water.",
    baseOccupancy: 2,
    maxOccupancy: 3,
    bedConfiguration: "1 king bed",
    priceIncrease: 100,
    imageUrls: {
      A: "https://images.unsplash.com/photo-1595576508898-0ad5c879a061?auto=format&fit=crop&w=1200&q=80",
      B: "https://images.unsplash.com/photo-1578683010236-d716f9a3f461?auto=format&fit=crop&w=1200&q=80",
    },
  },
  {
    name: "Family Garden Villa",
    code: "FAMILY",
    description: "A spacious villa with separate sleeping space for the whole family.",
    baseOccupancy: 2,
    maxOccupancy: 5,
    bedConfiguration: "1 king bed and 2 twin beds",
    priceIncrease: 160,
    imageUrls: {
      A: "https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=1200&q=80",
      B: "https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=1200&q=80",
    },
  },
];

function seededEntityId(suffix, entityCode, index) {
  const resortPrefix = suffix.toLowerCase();
  const sequence = String(index + 1).padStart(4, "0");
  return `${resortPrefix}9${entityCode}${sequence}-0000-4000-8000-000000000000`;
}

async function seedInventoryWindow(resortId, roomTypeId, totalCount) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const inventory = Array.from({ length: 90 }, (_, offset) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() + offset);
    return {
      resortId,
      roomTypeId,
      date,
      totalCount,
      availableCount: totalCount,
      soldCount: 0,
      status: "open",
    };
  });
  await prisma.roomInventory.createMany({ data: inventory, skipDuplicates: true });
}

async function seedAdditionalRoomTypes(resort, suffix) {
  for (const [index, option] of additionalRoomTypes.entries()) {
    const roomTypeId = seededEntityId(suffix, "00", index);
    const roomId = seededEntityId(suffix, "01", index);
    const ratePlanId = seededEntityId(suffix, "02", index);
    const imageUrl = option.imageUrls[suffix];
    const baseAmount = (Number(resort.baseAmount) + option.priceIncrease).toFixed(2);

    await prisma.roomType.upsert({
      where: { id: roomTypeId },
      update: {
        name: option.name,
        description: option.description,
        imageUrl,
        baseOccupancy: option.baseOccupancy,
        maxOccupancy: option.maxOccupancy,
        bedConfiguration: option.bedConfiguration,
        status: "active",
      },
      create: {
        id: roomTypeId,
        resortId: resort.id,
        name: option.name,
        code: `${option.code}-${suffix}`,
        description: option.description,
        imageUrl,
        baseOccupancy: option.baseOccupancy,
        maxOccupancy: option.maxOccupancy,
        bedConfiguration: option.bedConfiguration,
        status: "active",
      },
    });

    await prisma.room.upsert({
      where: { id: roomId },
      update: { roomNumber: `${suffix}-20${index + 1}`, status: "available" },
      create: {
        id: roomId,
        resortId: resort.id,
        roomTypeId,
        roomNumber: `${suffix}-20${index + 1}`,
        floor: "2",
        status: "available",
      },
    });

    await prisma.ratePlan.upsert({
      where: { id: ratePlanId },
      update: { baseAmount, status: "active" },
      create: {
        id: ratePlanId,
        resortId: resort.id,
        roomTypeId,
        name: `Flexible ${option.name} Rate`,
        code: `FLEX-${option.code}-${suffix}`,
        currency: resort.currency,
        baseAmount,
        status: "active",
      },
    });

    await seedInventoryWindow(resort.id, roomTypeId, 1);
  }
}

function hashPassword(value) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(value, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

async function seedResort(resort, suffix) {
  await prisma.resort.upsert({
    where: { id: resort.id },
    update: {
      name: resort.name,
      slug: resort.slug,
      status: "active",
      timezone: resort.timezone,
      currency: resort.currency,
    },
    create: {
      id: resort.id,
      name: resort.name,
      slug: resort.slug,
      status: "active",
      timezone: resort.timezone,
      currency: resort.currency,
    },
  });

  await prisma.resortDomain.upsert({
    where: { domain: resort.domain },
    update: { resortId: resort.id, status: "verified", verifiedAt: new Date() },
    create: {
      id: resort.domainId,
      resortId: resort.id,
      domain: resort.domain,
      status: "verified",
      verifiedAt: new Date(),
    },
  });

  const user = await prisma.user.upsert({
    where: { email: resort.email },
    update: {
      passwordHash: hashPassword(password),
      status: "active",
      emailVerifiedAt: new Date(),
    },
    create: {
      id: resort.userId,
      email: resort.email,
      passwordHash: hashPassword(password),
      status: "active",
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.resortStaff.upsert({
    where: { resortId_userId: { resortId: resort.id, userId: user.id } },
    update: { status: "active" },
    create: {
      id: resort.staffId,
      resortId: resort.id,
      userId: user.id,
      status: "active",
    },
  });

  await prisma.userRole.upsert({
    where: {
      resortId_userId_roleId: {
        resortId: resort.id,
        userId: user.id,
        roleId: ids.roleOwner,
      },
    },
    update: { status: "active" },
    create: {
      id: resort.userRoleId,
      resortId: resort.id,
      userId: user.id,
      roleId: ids.roleOwner,
      status: "active",
    },
  });

  const guestUser = await prisma.user.upsert({
    where: { email: `guest-${suffix.toLowerCase()}@example.test` },
    update: {
      passwordHash: hashPassword(password),
      status: "active",
      emailVerifiedAt: new Date(),
    },
    create: {
      id: resort.guestUserId,
      email: `guest-${suffix.toLowerCase()}@example.test`,
      passwordHash: hashPassword(password),
      status: "active",
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.userRole.upsert({
    where: {
      resortId_userId_roleId: {
        resortId: resort.id,
        userId: guestUser.id,
        roleId: ids.roleGuest,
      },
    },
    update: { status: "active" },
    create: {
      id: resort.guestUserRoleId,
      resortId: resort.id,
      userId: guestUser.id,
      roleId: ids.roleGuest,
      status: "active",
    },
  });

  await prisma.guest.upsert({
    where: { id: resort.guestId },
    update: {
      firstName: `Guest ${suffix}`,
      lastName: "Example",
      userId: guestUser.id,
      email: `guest-${suffix}@example.test`,
      phone: `+100000000${suffix}`,
      status: "active",
    },
    create: {
      id: resort.guestId,
      resortId: resort.id,
      userId: guestUser.id,
      firstName: `Guest ${suffix}`,
      lastName: "Example",
      email: `guest-${suffix}@example.test`,
      phone: `+100000000${suffix}`,
      status: "active",
    },
  });

  await prisma.guestPreference.upsert({
    where: { guestId: resort.guestId },
    update: { preferredChannel: "email", marketingConsent: false },
    create: {
      id: resort.preferenceId,
      resortId: resort.id,
      guestId: resort.guestId,
      preferredChannel: "email",
      marketingConsent: false,
    },
  });

  await prisma.guestNote.upsert({
    where: { id: resort.noteId },
    update: { note: `Development note for resort ${suffix}` },
    create: {
      id: resort.noteId,
      resortId: resort.id,
      guestId: resort.guestId,
      authorId: user.id,
      note: `Development note for resort ${suffix}`,
      status: "active",
    },
  });

  const standardRoomImage =
    suffix === "A"
      ? "https://images.unsplash.com/photo-1631049307264-da0ec9d70304?auto=format&fit=crop&w=1200&q=80"
      : "https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80";

  await prisma.roomType.upsert({
    where: { id: resort.roomTypeId },
    update: {
      name: `Standard Room ${suffix}`,
      imageUrl: standardRoomImage,
      status: "active",
    },
    create: {
      id: resort.roomTypeId,
      resortId: resort.id,
      name: `Standard Room ${suffix}`,
      code: `STD-${suffix}`,
      description: "Seeded standard room type",
      imageUrl: standardRoomImage,
      baseOccupancy: 2,
      maxOccupancy: 3,
      bedConfiguration: "1 queen bed",
      status: "active",
    },
  });

  await prisma.room.upsert({
    where: { id: resort.roomId },
    update: { roomNumber: `${suffix}-101`, status: "available" },
    create: {
      id: resort.roomId,
      resortId: resort.id,
      roomTypeId: resort.roomTypeId,
      roomNumber: `${suffix}-101`,
      floor: "1",
      status: "available",
    },
  });

  await prisma.roomAmenity.upsert({
    where: { id: resort.amenityId },
    update: { name: "Wi-Fi", status: "active" },
    create: {
      id: resort.amenityId,
      resortId: resort.id,
      roomTypeId: resort.roomTypeId,
      name: "Wi-Fi",
      code: "wifi",
      status: "active",
    },
  });

  await prisma.ratePlan.upsert({
    where: { id: resort.ratePlanId },
    update: { baseAmount: resort.baseAmount, status: "active" },
    create: {
      id: resort.ratePlanId,
      resortId: resort.id,
      roomTypeId: resort.roomTypeId,
      name: `Flexible Rate ${suffix}`,
      code: `FLEX-${suffix}`,
      currency: resort.currency,
      baseAmount: resort.baseAmount,
      status: "active",
    },
  });

  await prisma.seasonalRate.upsert({
    where: { id: resort.seasonalRateId },
    update: { amount: resort.baseAmount, status: "active" },
    create: {
      id: resort.seasonalRateId,
      resortId: resort.id,
      ratePlanId: resort.ratePlanId,
      startDate: new Date("2026-12-01T00:00:00Z"),
      endDate: new Date("2026-12-31T00:00:00Z"),
      amount: resort.baseAmount,
      status: "active",
    },
  });

  await prisma.roomInventory.upsert({
    where: { id: resort.inventoryId },
    update: { availableCount: 1, soldCount: 0, status: "open" },
    create: {
      id: resort.inventoryId,
      resortId: resort.id,
      roomTypeId: resort.roomTypeId,
      date: new Date("2026-12-20T00:00:00Z"),
      totalCount: 1,
      availableCount: 1,
      soldCount: 0,
      status: "open",
    },
  });
  await seedInventoryWindow(resort.id, resort.roomTypeId, 1);
  await seedAdditionalRoomTypes(resort, suffix);

  await prisma.booking.upsert({
    where: { id: resort.bookingId },
    update: {
      status: "confirmed",
      paymentStatus: "paid",
      total: resort.baseAmount,
    },
    create: {
      id: resort.bookingId,
      resortId: resort.id,
      guestId: resort.guestId,
      reference: `DEV-${suffix}-0001`,
      status: "confirmed",
      paymentStatus: "paid",
      currency: resort.currency,
      subtotal: resort.baseAmount,
      tax: "0",
      total: resort.baseAmount,
      checkIn: new Date("2026-12-20T00:00:00Z"),
      checkOut: new Date("2026-12-21T00:00:00Z"),
    },
  });

  await prisma.bookingItem.upsert({
    where: { id: resort.bookingItemId },
    update: { unitPrice: resort.baseAmount, subtotal: resort.baseAmount },
    create: {
      id: resort.bookingItemId,
      resortId: resort.id,
      bookingId: resort.bookingId,
      roomTypeId: resort.roomTypeId,
      roomId: resort.roomId,
      checkIn: new Date("2026-12-20T00:00:00Z"),
      checkOut: new Date("2026-12-21T00:00:00Z"),
      quantity: 1,
      unitPrice: resort.baseAmount,
      subtotal: resort.baseAmount,
      status: "active",
    },
  });

  await prisma.bookingGuest.upsert({
    where: { id: resort.bookingGuestId },
    update: { firstName: `Guest ${suffix}`, lastName: "Example" },
    create: {
      id: resort.bookingGuestId,
      resortId: resort.id,
      bookingId: resort.bookingId,
      guestId: resort.guestId,
      firstName: `Guest ${suffix}`,
      lastName: "Example",
      email: `guest-${suffix}@example.test`,
      phone: `+100000000${suffix}`,
    },
  });

  await prisma.payment.upsert({
    where: { id: resort.paymentId },
    update: { status: "succeeded", amount: resort.baseAmount },
    create: {
      id: resort.paymentId,
      resortId: resort.id,
      bookingId: resort.bookingId,
      provider: "development",
      providerReference: `DEV-PAY-${suffix}-0001`,
      status: "succeeded",
      currency: resort.currency,
      amount: resort.baseAmount,
    },
  });

  await prisma.coupon.upsert({
    where: { id: resort.couponId },
    update: { status: "active" },
    create: {
      id: resort.couponId,
      resortId: resort.id,
      code: `DEV-${suffix}`,
      type: "fixed",
      value: "10",
      status: "active",
      maxUses: 100,
    },
  });

  await prisma.service.upsert({
    where: { id: resort.serviceId },
    update: { price: "25", status: "active" },
    create: {
      id: resort.serviceId,
      resortId: resort.id,
      name: "Airport Transfer",
      code: "AIRPORT",
      price: "25",
      currency: resort.currency,
      status: "active",
    },
  });

  await prisma.serviceRequest.upsert({
    where: { id: resort.serviceRequestId },
    update: { status: "requested", total: "25" },
    create: {
      id: resort.serviceRequestId,
      resortId: resort.id,
      bookingId: resort.bookingId,
      guestId: resort.guestId,
      serviceId: resort.serviceId,
      status: "requested",
      quantity: 1,
      unitPrice: "25",
      total: "25",
    },
  });

  await prisma.enquiry.upsert({
    where: { id: resort.enquiryId },
    update: { status: "new" },
    create: {
      id: resort.enquiryId,
      resortId: resort.id,
      guestId: resort.guestId,
      source: "website",
      status: "new",
      subject: "Development enquiry",
      message: "Seeded development enquiry",
      contactEmail: `guest-${suffix}@example.test`,
    },
  });

  await prisma.review.upsert({
    where: { id: resort.reviewId },
    update: { status: "published", rating: 5 },
    create: {
      id: resort.reviewId,
      resortId: resort.id,
      bookingId: resort.bookingId,
      guestId: resort.guestId,
      rating: 5,
      comment: "Seeded development review",
      status: "published",
    },
  });

  await prisma.notification.upsert({
    where: { id: resort.notificationId },
    update: { status: "sent", sentAt: new Date() },
    create: {
      id: resort.notificationId,
      resortId: resort.id,
      guestId: resort.guestId,
      bookingId: resort.bookingId,
      channel: "email",
      type: "booking_confirmation",
      status: "sent",
      subject: "Development booking confirmation",
      body: "Seeded development notification",
      payload: { source: "seed" },
      sentAt: new Date(),
    },
  });

  await prisma.automationWorkflow.upsert({
    where: { id: resort.workflowId },
    update: { status: "active", definition: { steps: ["notify"] } },
    create: {
      id: resort.workflowId,
      resortId: resort.id,
      name: `Booking notification ${suffix}`,
      triggerType: "booking.confirmed",
      status: "active",
      definition: { steps: ["notify"] },
    },
  });

  await prisma.automationLog.upsert({
    where: { id: resort.automationLogId },
    update: {
      status: "completed",
      definition: { steps: ["notify"] },
      completedAt: new Date(),
    },
    create: {
      id: resort.automationLogId,
      resortId: resort.id,
      workflowId: resort.workflowId,
      status: "completed",
      triggerPayload: { bookingId: resort.bookingId },
      definition: { steps: ["notify"] },
      output: { notification: "sent" },
      completedAt: new Date(),
    },
  });

  await prisma.auditLog.upsert({
    where: { id: resort.auditLogId },
    update: { action: "seed.updated", afterData: { resortId: resort.id } },
    create: {
      id: resort.auditLogId,
      resortId: resort.id,
      actorUserId: user.id,
      action: "seed.created",
      entityType: "resort",
      entityId: resort.id,
      afterData: { resortId: resort.id },
    },
  });

  await prisma.housekeepingTask.upsert({
    where: { id: resort.housekeepingTaskId },
    update: { status: "pending" },
    create: {
      id: resort.housekeepingTaskId,
      resortId: resort.id,
      roomId: resort.roomId,
      bookingId: resort.bookingId,
      assignedToUserId: user.id,
      status: "pending",
      priority: "normal",
      notes: "Seeded housekeeping task",
    },
  });

  await prisma.maintenanceTask.upsert({
    where: { id: resort.maintenanceTaskId },
    update: { status: "open" },
    create: {
      id: resort.maintenanceTaskId,
      resortId: resort.id,
      roomId: resort.roomId,
      assignedToUserId: user.id,
      status: "open",
      priority: "normal",
      title: "Seeded maintenance task",
      description: "Development-only maintenance task",
    },
  });

  await prisma.campaign.upsert({
    where: { id: resort.campaignId },
    update: { status: "draft" },
    create: {
      id: resort.campaignId,
      resortId: resort.id,
      name: `Development campaign ${suffix}`,
      channel: "email",
      status: "draft",
      content: { subject: "Development campaign" },
    },
  });

  await prisma.subscription.upsert({
    where: { id: resort.subscriptionId },
    update: { status: "active", amount: "99" },
    create: {
      id: resort.subscriptionId,
      resortId: resort.id,
      planCode: "development",
      status: "active",
      currency: resort.currency,
      amount: "99",
      startsAt: new Date(),
    },
  });
}

async function seedWebsite(resortId) {
  const branding = {
    accentColor: "#a26949",
    inkColor: "#243630",
    backgroundColor: "#f7f5f0",
    announcement: "A place to slow down and find your own rhythm",
    footerNote: "Thoughtful stays, rooted in place.",
    contactEmail: "stay@castouricove.example",
    contactPhone: "+91 80 5555 0140",
  };
  const navigation = [
    { label: "The story", href: "/about" },
    { label: "Stay", href: "/rooms" },
    { label: "Dining", href: "/dining" },
    { label: "Wellness", href: "/wellness" },
    { label: "Experiences", href: "/experiences" },
    { label: "Journal", href: "/journal" },
  ];
  await prisma.websiteSettings.upsert({
    where: { resortId },
    update: {
      locale: "en",
      supportedLocales: ["en", "hi"],
      template: "coastal-editorial",
      branding,
      navigation,
      socialLinks: {
        instagram: "https://www.instagram.com/",
        facebook: "https://www.facebook.com/",
      },
      seoDefaults: {
        title: "Castouri Cove | A considered coastal escape",
        description: "A slower rhythm, warm hospitality and thoughtful stays by the water.",
      },
    },
    create: {
      resortId,
      locale: "en",
      supportedLocales: ["en", "hi"],
      template: "coastal-editorial",
      branding,
      navigation,
      socialLinks: {
        instagram: "https://www.instagram.com/",
        facebook: "https://www.facebook.com/",
      },
      seoDefaults: {
        title: "Castouri Cove | A considered coastal escape",
        description: "A slower rhythm, warm hospitality and thoughtful stays by the water.",
      },
    },
  });

  const pages = [
    {
      type: "home",
      slug: "home",
      title: "Where Luxury Meets Serenity",
      excerpt:
        "Discover a world of refined comfort, breathtaking surroundings, and unforgettable resort experiences.",
      heroImage:
        "https://images.unsplash.com/photo-1520250497591-112f2f40a3f4?auto=format&fit=crop&w=2200&q=85",
      content: {
        eyebrow: "AN EXCEPTIONAL ESCAPE",
        ctaLabel: "Explore Our Resort",
        ctaHref: "rooms",
        caption: "A softer kind of escape",
        sections: [
          {
            eyebrow: "ROOTED IN PLACE",
            heading: "Room to breathe. Space to belong.",
            body: "At Castouri Cove, the best moments are often the simplest: a long breakfast, a quiet path to the shore, the last light settling over the water. Our small collection of stays is shaped around a more considered way to travel.",
            imageUrl:
              "https://images.unsplash.com/photo-1445019980597-93fa8acb246c?auto=format&fit=crop&w=1200&q=80",
            imageAlt: "A calm, light-filled resort room",
          },
          {
            eyebrow: "A TABLE WITH A SENSE OF PLACE",
            heading: "Good things gather around the table.",
            body: "Seasonal ingredients, unhurried service and recipes that bring people together. Come for breakfast in the garden or stay as the evening unfolds.",
            imageUrl:
              "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1200&q=80",
            imageAlt: "A thoughtfully set dining table",
          },
        ],
      },
      seoTitle: "Castouri Cove | A considered coastal escape",
      seoDescription:
        "Discover thoughtful stays, dining and restorative experiences at Castouri Cove.",
    },
    {
      type: "page",
      slug: "about",
      title: "A slower way to see the coast",
      excerpt:
        "A small resort with a generous sense of welcome, shaped by the quiet beauty of its surroundings.",
      heroImage:
        "https://images.unsplash.com/photo-1473116763249-2faaef81ccda?auto=format&fit=crop&w=2000&q=85",
      content: {
        eyebrow: "OUR STORY",
        intro:
          "Castouri Cove was imagined as a place to feel at ease: close to nature, open to discovery and guided by warm, genuine hospitality.",
        sections: [
          {
            heading: "Made for meaningful moments",
            body: "From the first welcome to the last cup of tea, every detail is considered and every guest is invited to make the days their own.",
            imageUrl:
              "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1200&q=80",
          },
        ],
      },
    },
    {
      type: "page",
      slug: "rooms",
      title: "A place to call your own",
      excerpt:
        "Thoughtful rooms and private hideaways, with room for quiet mornings and restorative nights.",
      heroImage:
        "https://images.unsplash.com/photo-1540518614846-7eded433c457?auto=format&fit=crop&w=2000&q=85",
      content: {
        eyebrow: "STAY AWHILE",
        intro: "Natural textures, considered comforts and a little more room to simply be.",
        sections: [
          {
            heading: "Ocean-view villa",
            body: "A private terrace, soft morning light and an easy connection to the landscape. A relaxed retreat for two.",
            imageUrl:
              "https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=1200&q=80",
          },
          {
            heading: "Garden suite",
            body: "A quiet corner surrounded by green, with space to settle in and let the day unfold.",
            imageUrl:
              "https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?auto=format&fit=crop&w=1200&q=80",
          },
        ],
      },
    },
    {
      type: "room",
      slug: "ocean-view-villa",
      title: "Ocean-view villa",
      excerpt: "A private terrace, soft morning light and an easy connection to the water.",
      heroImage:
        "https://images.unsplash.com/photo-1616594039964-ae9021a400a0?auto=format&fit=crop&w=2000&q=85",
      content: {
        eyebrow: "A PRIVATE HIDEAWAY",
        intro: "A quiet retreat where the horizon is part of the room.",
        sections: [
          {
            heading: "The details",
            body: "King bed · Private terrace · Rain shower · Thoughtful in-room comforts",
          },
          {
            heading: "Make it yours",
            body: "Speak with our team about dates, accessibility needs and the details that make a stay feel personal.",
          },
        ],
      },
    },
    {
      type: "gallery",
      slug: "gallery",
      title: "A glimpse of the Cove",
      excerpt: "Small moments, open horizons and the quiet beauty of a day by the water.",
      heroImage:
        "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=2000&q=85",
      content: {
        gallery: [
          "https://images.unsplash.com/photo-1500375592092-40eb2168fd21?auto=format&fit=crop&w=1200&q=80",
          "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1200&q=80",
          "https://images.unsplash.com/photo-1540541338287-41700207dee6?auto=format&fit=crop&w=1200&q=80",
          "https://images.unsplash.com/photo-1445019980597-93fa8acb246c?auto=format&fit=crop&w=1200&q=80",
          "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1200&q=80",
        ],
      },
    },
    {
      type: "dining",
      slug: "dining",
      title: "Gather, taste, linger",
      excerpt: "A welcoming table, seasonal ingredients and meals that make room for conversation.",
      heroImage:
        "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=2000&q=85",
      content: {
        eyebrow: "DINING AT THE COVE",
        sections: [
          {
            heading: "The Cove Kitchen",
            body: "A relaxed dining room where fresh, seasonal produce and generous hospitality set the tone. Ask our team about today's menu and dietary options.",
            imageUrl:
              "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1200&q=80",
          },
        ],
      },
    },
    {
      type: "activity",
      slug: "activities",
      title: "Follow your curiosity",
      excerpt: "A collection of gentle adventures and simple pleasures, arranged at your own pace.",
      heroImage:
        "https://images.unsplash.com/photo-1473116763249-2faaef81ccda?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "Along the shore",
            body: "Take a quiet walk, watch the changing light or ask our hosts about the best local spots to explore.",
          },
          {
            heading: "Days made your way",
            body: "Our team can help you plan a relaxed day based on your interests and the season.",
          },
        ],
      },
    },
    {
      type: "wellness",
      slug: "wellness",
      title: "Make space to restore",
      excerpt: "A softer rhythm for body and mind, with time to pause, breathe and feel renewed.",
      heroImage:
        "https://images.unsplash.com/photo-1519823551278-64ac92734fb1?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "A moment just for you",
            body: "Ask our hosts about available treatments, opening hours and how to make a wellness moment part of your stay.",
            imageUrl:
              "https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=1200&q=80",
          },
        ],
      },
    },
    {
      type: "package",
      slug: "experiences",
      title: "Make a little more of your stay",
      excerpt:
        "Thoughtful experiences to mark a moment, reconnect or simply enjoy being somewhere new.",
      heroImage:
        "https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "A slower weekend",
            body: "Pair a restful stay with an unhurried meal and a little time to explore. Contact our team to tailor your visit.",
          },
          {
            heading: "A celebration by the water",
            body: "Tell us what you are celebrating and we will help you plan the details.",
          },
        ],
      },
    },
    {
      type: "offer",
      slug: "offers",
      title: "A little invitation to stay",
      excerpt: "Seasonal offers and considered touches, shared directly by the resort.",
      heroImage:
        "https://images.unsplash.com/photo-1510798831971-661eb04b3739?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "Stay a little longer",
            body: "Ask our team about current availability and offers for your preferred dates. All offers are subject to availability and the resort's booking policies.",
          },
        ],
      },
    },
    {
      type: "location",
      slug: "location",
      title: "A welcome away from the everyday",
      excerpt:
        "Our team can help you plan your journey and share local recommendations before you arrive.",
      heroImage:
        "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "Getting here",
            body: "Please contact the resort for verified directions, arrival information and local transport options.",
          },
        ],
      },
    },
    {
      type: "contact",
      slug: "contact",
      title: "We are here to help",
      excerpt:
        "From a first question to a special request, our team would be delighted to hear from you.",
      heroImage:
        "https://images.unsplash.com/photo-1499244571948-7ccddb3583f1?auto=format&fit=crop&w=2000&q=85",
      content: {
        eyebrow: "GET IN TOUCH",
        ctaLabel: "Email the resort",
        ctaHref: "mailto:stay@castouricove.example",
      },
    },
    {
      type: "blog",
      slug: "journal",
      title: "Notes from the coast",
      excerpt: "Ideas, rituals and local discoveries to inspire a more thoughtful escape.",
      heroImage:
        "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "The pleasure of a slower morning",
            body: "A journal for little discoveries, seasonal rituals and thoughtful ways to travel.",
          },
        ],
      },
    },
    {
      type: "review",
      slug: "guest-stories",
      title: "In their own words",
      excerpt: "Stories and kind words shared by guests after their time at the Cove.",
      heroImage:
        "https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=2000&q=85",
      content: {
        sections: [
          {
            heading: "A stay to remember",
            body: "“A thoughtful welcome, a peaceful room and time to properly unwind.” — A guest",
          },
          {
            heading: "We would love to host you",
            body: "Have a question before booking? Our team is happy to help you plan a stay that suits you.",
          },
        ],
      },
    },
    {
      type: "policy",
      slug: "booking-policies",
      title: "Booking policies",
      excerpt: "Clear information to help you plan your stay with confidence.",
      content: {
        sections: [
          {
            heading: "Reservations",
            body: "Reservation terms, payment schedules and cancellation conditions are confirmed with your booking. Please review the terms provided for your selected dates.",
          },
          {
            heading: "Arrival and departure",
            body: "Please contact the resort directly to confirm check-in and check-out times for your reservation.",
          },
          {
            heading: "Changes and cancellations",
            body: "Changes and cancellations are subject to the rate plan and terms confirmed at the time of booking.",
          },
        ],
      },
    },
    {
      type: "policy",
      slug: "privacy",
      title: "Privacy policy",
      excerpt: "How the resort handles information shared through this website.",
      content: {
        sections: [
          {
            heading: "Information you share",
            body: "When you contact the resort, information you provide is used to respond to your enquiry and support your requested services.",
          },
          {
            heading: "Your choices",
            body: "You may contact the resort to ask about, correct or request deletion of personal information, subject to applicable legal requirements.",
          },
        ],
      },
    },
    {
      type: "policy",
      slug: "terms",
      title: "Website terms",
      excerpt: "Important information about using the resort website.",
      content: {
        sections: [
          {
            heading: "Website information",
            body: "Website details are provided for general information and may change. Reservation terms are those confirmed with your booking.",
          },
          {
            heading: "Contact",
            body: "Please contact the resort if you need clarification about any information published here.",
          },
        ],
      },
    },
  ];

  for (const page of pages) {
    await prisma.websitePage.upsert({
      where: {
        resortId_locale_slug: { resortId, locale: "en", slug: page.slug },
      },
      update: {
        type: page.type,
        title: page.title,
        excerpt: page.excerpt ?? null,
        content: page.content,
        heroImage: page.heroImage ?? null,
        seoTitle: page.seoTitle ?? page.title,
        seoDescription: page.seoDescription ?? page.excerpt ?? null,
        status: "published",
        publishedAt: new Date(),
        deletedAt: null,
      },
      create: {
        resortId,
        locale: "en",
        type: page.type,
        slug: page.slug,
        title: page.title,
        excerpt: page.excerpt ?? null,
        content: page.content,
        heroImage: page.heroImage ?? null,
        seoTitle: page.seoTitle ?? page.title,
        seoDescription: page.seoDescription ?? page.excerpt ?? null,
        status: "published",
        publishedAt: new Date(),
      },
    });
  }
}

async function main() {
  const roleDefinitions = [
    ["resort_owner", "Resort Owner"],
    ["general_manager", "General Manager"],
    ["reservation_manager", "Reservation Manager"],
    ["receptionist", "Receptionist"],
    ["accountant", "Accountant"],
    ["marketing_manager", "Marketing Manager"],
    ["housekeeping_staff", "Housekeeping Staff"],
    ["maintenance_staff", "Maintenance Staff"],
    ["guest_account", "Guest Account"],
    ["super_admin", "Super Admin"],
    ["platform_support", "Platform Support"],
  ];
  const permissionDefinitions = [
    ["resort.read", "Read resort data"],
    ["resort.manage", "Manage resort configuration"],
    ["staff.read", "Read staff"],
    ["staff.invite", "Invite resort staff"],
    ["staff.manage", "Activate or deactivate staff"],
    ["bookings.read", "Read bookings"],
    ["bookings.manage", "Manage bookings"],
    ["rooms.read", "Read rooms and categories"],
    ["rooms.manage", "Manage rooms and categories"],
    ["rates.read", "Read rates and inventory"],
    ["rates.manage", "Manage rates and seasonal pricing"],
    ["inventory.read", "Read room inventory"],
    ["inventory.manage", "Manage room inventory"],
    ["guests.read", "Read guest profiles"],
    ["guests.manage", "Manage guest profiles"],
    ["guests.export", "Export resort guest data"],
    ["guests.merge", "Merge duplicate guest profiles"],
    ["guests.privacy.manage", "Manage guest data rights requests"],
    ["guest.crm.settings.manage", "Manage guest CRM and retention settings"],
    ["enquiries.read", "Read guest enquiries"],
    ["enquiries.manage", "Manage guest enquiries"],
    ["payments.read", "Read payments"],
    ["payments.manage", "Manage payment gateway configuration"],
    ["payments.record", "Record manual payments"],
    ["payments.refund", "Issue payment refunds"],
    ["reports.read", "Read reports"],
    ["reports.finance", "Read financial reports"],
    ["campaigns.manage", "Manage campaigns"],
    ["communications.read", "Read communication history and settings"],
    ["communications.manage", "Manage communication templates"],
    ["communications.config", "Configure resort communication providers"],
    ["communications.send", "Send guest communications"],
    ["communications.consent", "Manage channel-specific marketing consent"],
    ["ota.read", "Read OTA channel connections and synchronization status"],
    ["ota.manage", "Manage OTA connection requests and property mappings"],
    ["ota.sync", "Request OTA synchronization"],
    ["coupons.manage", "Manage offers and coupons"],
    ["housekeeping.read", "Read housekeeping tasks"],
    ["housekeeping.manage", "Manage housekeeping tasks"],
    ["maintenance.read", "Read maintenance tasks"],
    ["maintenance.manage", "Manage maintenance tasks"],
    ["automation.read", "Read resort automation workflows and executions"],
    ["automation.manage", "Create, edit and activate resort automation workflows"],
    ["guest.self.read", "Read own guest data"],
    ["guest.self.manage", "Manage own guest data"],
    ["bookings.self.read", "Read own bookings"],
    ["platform.users.manage", "Manage platform users"],
    ["platform.roles.manage", "Manage platform roles"],
    ["platform.resorts.manage", "Manage resorts"],
    ["platform.support.read", "Read platform support data"],
    ["platform.subscriptions.manage", "Manage platform subscriptions and plans"],
    ["platform.billing.read", "Read platform billing history"],
    ["platform.billing.manage", "Issue invoices and manage billing records"],
    ["platform.analytics.read", "Read platform-wide analytics and usage"],
    ["platform.audit.read", "Read platform-wide audit logs"],
    ["platform.settings.manage", "Manage platform configuration"],
    ["website.manage", "Manage resort website content"],
  ];
  const rolePermissions = {
    resort_owner: permissionDefinitions
      .map(([code]) => code)
      .filter((code) => !code.startsWith("platform.")),
    general_manager: [
      "resort.read",
      "resort.manage",
      "staff.read",
      "staff.invite",
      "staff.manage",
      "bookings.read",
      "bookings.manage",
      "rooms.read",
      "rooms.manage",
      "rates.read",
      "rates.manage",
      "inventory.read",
      "inventory.manage",
      "guests.read",
      "guests.manage",
      "guests.export",
      "guests.merge",
      "guests.privacy.manage",
      "guest.crm.settings.manage",
      "enquiries.read",
      "enquiries.manage",
      "payments.read",
      "payments.manage",
      "payments.record",
      "payments.refund",
      "reports.read",
      "reports.finance",
      "campaigns.manage",
      "communications.read",
      "communications.manage",
      "communications.config",
      "communications.send",
      "communications.consent",
      "ota.read",
      "ota.manage",
      "ota.sync",
      "coupons.manage",
      "housekeeping.read",
      "housekeeping.manage",
      "maintenance.read",
      "maintenance.manage",
      "automation.read",
      "automation.manage",
      "website.manage",
    ],
    reservation_manager: [
      "resort.read",
      "staff.read",
      "bookings.read",
      "bookings.manage",
      "guests.read",
      "guests.manage",
      "enquiries.read",
      "enquiries.manage",
      "rooms.read",
      "rates.read",
      "inventory.read",
      "inventory.manage",
      "payments.read",
      "payments.record",
      "communications.read",
      "communications.send",
      "ota.read",
      "ota.sync",
    ],
    receptionist: [
      "resort.read",
      "bookings.read",
      "bookings.manage",
      "guests.read",
      "guests.manage",
      "enquiries.read",
      "rooms.read",
      "inventory.read",
      "payments.read",
      "payments.record",
      "communications.read",
      "communications.send",
    ],
    accountant: [
      "resort.read",
      "bookings.read",
      "payments.read",
      "payments.manage",
      "payments.record",
      "payments.refund",
      "reports.read",
      "reports.finance",
    ],
    marketing_manager: [
      "resort.read",
      "guests.read",
      "enquiries.read",
      "enquiries.manage",
      "reports.read",
      "coupons.manage",
      "campaigns.manage",
      "communications.read",
      "communications.manage",
      "communications.send",
      "communications.consent",
      "website.manage",
    ],
    housekeeping_staff: ["resort.read", "rooms.read", "housekeeping.read", "housekeeping.manage"],
    maintenance_staff: ["resort.read", "rooms.read", "maintenance.read", "maintenance.manage"],
    guest_account: ["guest.self.read", "guest.self.manage", "bookings.self.read"],
    super_admin: permissionDefinitions
      .map(([code]) => code)
      .filter((code) => code.startsWith("platform.")),
    platform_support: ["platform.support.read"],
  };
  const rolesByCode = new Map();
  const permissionsByCode = new Map();
  await prisma.$transaction(
    async (tx) => {
      const roleCodes = roleDefinitions.map(([code]) => code);
      const permissionCodes = permissionDefinitions.map(([code]) => code);
      await tx.role.updateMany({
        where: { code: { in: ["resort_admin", "resort_staff"] } },
        data: { status: "inactive" },
      });

      const existingRoles = await tx.role.findMany({
        where: { code: { in: roleCodes } },
        select: { id: true, code: true },
      });
      const existingRoleCodes = new Set(existingRoles.map(({ code }) => code));
      await tx.role.createMany({
        data: roleDefinitions
          .filter(([code]) => !existingRoleCodes.has(code))
          .map(([code, name]) => ({
            ...(code === "resort_owner"
              ? { id: ids.roleOwner }
              : code === "guest_account"
                ? { id: ids.roleGuest }
                : {}),
            code,
            name,
            status: "active",
          })),
        skipDuplicates: true,
      });
      await tx.role.updateMany({
        where: { code: { in: roleCodes } },
        data: { status: "active" },
      });

      const existingPermissions = await tx.permission.findMany({
        where: { code: { in: permissionCodes } },
        select: { id: true, code: true },
      });
      const existingPermissionCodes = new Set(existingPermissions.map(({ code }) => code));
      await tx.permission.createMany({
        data: permissionDefinitions
          .filter(([code]) => !existingPermissionCodes.has(code))
          .map(([code, name]) => ({ code, name, status: "active" })),
        skipDuplicates: true,
      });
      await tx.permission.updateMany({
        where: { code: { in: permissionCodes } },
        data: { status: "active" },
      });

      const [roles, permissions] = await Promise.all([
        tx.role.findMany({
          where: { code: { in: roleCodes } },
          select: { id: true, code: true },
        }),
        tx.permission.findMany({
          where: { code: { in: permissionCodes } },
          select: { id: true, code: true },
        }),
      ]);
      for (const role of roles) rolesByCode.set(role.code, role);
      for (const permission of permissions) permissionsByCode.set(permission.code, permission);

      const rolePermissionRows = Object.entries(rolePermissions).flatMap(([roleCode, codes]) =>
        codes.map((permissionCode) => ({
          roleId: rolesByCode.get(roleCode).id,
          permissionId: permissionsByCode.get(permissionCode).id,
        })),
      );
      await tx.rolePermission.createMany({
        data: rolePermissionRows,
        skipDuplicates: true,
      });
    },
    { maxWait: 10000, timeout: 60000 },
  );

  for (const [id, email, roleCode] of [
    [ids.platformAdmin, "platform-admin@example.test", "super_admin"],
    [ids.platformSupport, "platform-support@example.test", "platform_support"],
  ]) {
    const user = await prisma.user.upsert({
      where: { email },
      update: {
        passwordHash: hashPassword(password),
        status: "active",
        emailVerifiedAt: new Date(),
      },
      create: {
        id,
        email,
        passwordHash: hashPassword(password),
        status: "active",
        emailVerifiedAt: new Date(),
      },
    });
    await prisma.platformUserRole.upsert({
      where: {
        userId_roleId: {
          userId: user.id,
          roleId: rolesByCode.get(roleCode).id,
        },
      },
      update: { status: "active" },
      create: {
        userId: user.id,
        roleId: rolesByCode.get(roleCode).id,
        status: "active",
      },
    });
  }

  await seedResort(
    {
      id: ids.resortA,
      name: "Castouri Cove",
      slug: "castouri-resort-a",
      domain: "a.castouri.local",
      domainId: "a1111111-1111-4111-8111-111111111111",
      timezone: "Asia/Kolkata",
      currency: "INR",
      email: "resort-a-admin@example.test",
      userId: ids.userA,
      staffId: "a2222222-2222-4222-8222-222222222222",
      userRoleId: "a3aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      guestUserId: ids.guestA,
      guestUserRoleId: "a3444444-4444-4444-8444-444444444444",
      guestId: "a4444444-4444-4444-8444-444444444444",
      preferenceId: "a5555555-5555-4555-8555-555555555555",
      noteId: "a6666666-6666-4666-8666-666666666666",
      roomTypeId: "a7777777-7777-4777-8777-777777777777",
      roomId: "a8888888-8888-4888-8888-888888888888",
      amenityId: "a9999999-9999-4999-8999-999999999999",
      ratePlanId: "aa111111-1111-4111-8111-111111111111",
      seasonalRateId: "aa222222-2222-4222-8222-222222222222",
      inventoryId: "aa333333-3333-4333-8333-333333333333",
      bookingId: "aa444444-4444-4444-8444-444444444444",
      bookingItemId: "aa555555-5555-4555-8555-555555555555",
      bookingGuestId: "aa666666-6666-4666-8666-666666666666",
      paymentId: "aa777777-7777-4777-8777-777777777777",
      couponId: "aa888888-8888-4888-8888-888888888888",
      serviceId: "aa999999-9999-4999-8999-999999999999",
      serviceRequestId: "ab111111-1111-4111-8111-111111111111",
      enquiryId: "ab222222-2222-4222-8222-222222222222",
      reviewId: "ab333333-3333-4333-8333-333333333333",
      notificationId: "ab444444-4444-4444-8444-444444444444",
      workflowId: "ab555555-5555-4555-8555-555555555555",
      automationLogId: "ab666666-6666-4666-8666-666666666666",
      auditLogId: "ab777777-7777-4777-8777-777777777777",
      housekeepingTaskId: "ab888888-8888-4888-8888-888888888888",
      maintenanceTaskId: "ab999999-9999-4999-8999-999999999999",
      campaignId: "ac111111-1111-4111-8111-111111111111",
      subscriptionId: "ac222222-2222-4222-8222-222222222222",
      baseAmount: "125",
    },
    "A",
  );
  await seedWebsite(ids.resortA);

  const resortRoleCodes = [
    "general_manager",
    "reservation_manager",
    "receptionist",
    "accountant",
    "marketing_manager",
    "housekeeping_staff",
    "maintenance_staff",
  ];
  for (const [index, roleCode] of resortRoleCodes.entries()) {
    const sequence = String(index + 1).padStart(12, "0");
    const user = await prisma.user.upsert({
      where: { email: `${roleCode}@example.test` },
      update: {
        passwordHash: hashPassword(password),
        status: "active",
        emailVerifiedAt: new Date(),
      },
      create: {
        id: `f${String(index + 1).padStart(7, "0")}-0000-4000-8000-${sequence}`,
        email: `${roleCode}@example.test`,
        passwordHash: hashPassword(password),
        displayName: roleCode.replaceAll("_", " "),
        status: "active",
        emailVerifiedAt: new Date(),
      },
    });
    await prisma.resortStaff.upsert({
      where: {
        resortId_userId: { resortId: ids.resortA, userId: user.id },
      },
      update: { status: "active", deletedAt: null },
      create: {
        resortId: ids.resortA,
        userId: user.id,
        status: "active",
      },
    });
    await prisma.userRole.upsert({
      where: {
        resortId_userId_roleId: {
          resortId: ids.resortA,
          userId: user.id,
          roleId: rolesByCode.get(roleCode).id,
        },
      },
      update: { status: "active" },
      create: {
        resortId: ids.resortA,
        userId: user.id,
        roleId: rolesByCode.get(roleCode).id,
        status: "active",
      },
    });
  }

  await seedResort(
    {
      id: ids.resortB,
      name: "Castouri Resort B",
      slug: "castouri-resort-b",
      domain: "b.castouri.local",
      domainId: "b1111111-1111-4111-8111-111111111111",
      timezone: "Europe/Berlin",
      currency: "EUR",
      email: "resort-b-admin@example.test",
      userId: ids.userB,
      staffId: "b2222222-2222-4222-8222-222222222222",
      userRoleId: "b3aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      guestUserId: ids.guestB,
      guestUserRoleId: "b3444444-4444-4444-8444-444444444444",
      guestId: "b4444444-4444-4444-8444-444444444444",
      preferenceId: "b5555555-5555-4555-8555-555555555555",
      noteId: "b6666666-6666-4666-8666-666666666666",
      roomTypeId: "b7777777-7777-4777-8777-777777777777",
      roomId: "b8888888-8888-4888-8888-888888888888",
      amenityId: "b9999999-9999-4999-8999-999999999999",
      ratePlanId: "ba111111-1111-4111-8111-111111111111",
      seasonalRateId: "ba222222-2222-4222-8222-222222222222",
      inventoryId: "ba333333-3333-4333-8333-333333333333",
      bookingId: "ba444444-4444-4444-8444-444444444444",
      bookingItemId: "ba555555-5555-4555-8555-555555555555",
      bookingGuestId: "ba666666-6666-4666-8666-666666666666",
      paymentId: "ba777777-7777-4777-8777-777777777777",
      couponId: "ba888888-8888-4888-8888-888888888888",
      serviceId: "ba999999-9999-4999-8999-999999999999",
      serviceRequestId: "bb111111-1111-4111-8111-111111111111",
      enquiryId: "bb222222-2222-4222-8222-222222222222",
      reviewId: "bb333333-3333-4333-8333-333333333333",
      notificationId: "bb444444-4444-4444-8444-444444444444",
      workflowId: "bb555555-5555-4555-8555-555555555555",
      automationLogId: "bb666666-6666-4666-8666-666666666666",
      auditLogId: "bb777777-7777-4777-8777-777777777777",
      housekeepingTaskId: "bb888888-8888-4888-8888-888888888888",
      maintenanceTaskId: "bb999999-9999-4999-8999-999999999999",
      campaignId: "bc111111-1111-4111-8111-111111111111",
      subscriptionId: "bc222222-2222-4222-8222-222222222222",
      baseAmount: "175",
    },
    "B",
  );

  console.log("Seeded two independent development resorts");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
