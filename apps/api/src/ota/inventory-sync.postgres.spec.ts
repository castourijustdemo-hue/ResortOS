import { randomUUID } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { GuestIdentityService } from "../crm/guest-identity.service";
import { PlatformService } from "../platform/platform.service";
import { PrismaService } from "../common/database/prisma.service";
import { BookingService } from "../booking/booking.service";
import { OtaConnector } from "./ota-connector";
import { OtaConnectorRegistry } from "./ota-connector.registry";
import { InventorySyncService } from "./inventory-sync.service";

const describeWithDatabase =
  process.env.RUN_INVENTORY_SYNC_DB_TESTS === "true" ? describe : describe.skip;

describeWithDatabase("InventorySyncService PostgreSQL concurrency", () => {
  const prisma = new PrismaService();
  const resortId = randomUUID();
  const connectionId = randomUUID();
  const roomTypeId = randomUUID();
  const propertyId = randomUUID();
  const channelCode = `sync_test_${randomUUID()}`;
  let channelId: string | undefined;
  let ratePlanId = "";

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.resort.create({
      data: { id: resortId, name: "Outbox integration test", slug: `sync-${resortId}` },
    });
    const channel = await prisma.oTAChannel.create({
      data: { code: channelCode, name: "Outbox test channel" },
    });
    channelId = channel.id;
    await prisma.oTAConnection.create({
      data: {
        id: connectionId,
        resortId,
        channelId,
        name: "Integration connection",
        status: "active",
        credentialsEncrypted: "encrypted-test-value",
      },
    });
    await prisma.roomType.create({
      data: { id: roomTypeId, resortId, name: "Test room", code: "TEST" },
    });
    const ratePlan = await prisma.ratePlan.create({
      data: {
        resortId,
        roomTypeId,
        name: "Test rate",
        code: "TEST",
        currency: "USD",
        baseAmount: 100,
      },
    });
    ratePlanId = ratePlan.id;
    await prisma.room.create({
      data: { resortId, roomTypeId, roomNumber: "T-1" },
    });
    await prisma.roomInventory.create({
      data: {
        resortId,
        roomTypeId,
        date: new Date("2032-01-02T00:00:00.000Z"),
        totalCount: 1,
        availableCount: 1,
        soldCount: 0,
        blockedCount: 0,
      },
    });
    await prisma.oTAProperty.create({
      data: {
        id: propertyId,
        resortId,
        connectionId,
        externalPropertyId: "test-property",
        name: "Test property",
        status: "active",
      },
    });
    await prisma.oTARoomMapping.create({
      data: {
        resortId,
        connectionId,
        propertyId,
        roomTypeId,
        externalRoomId: "test-room",
        status: "active",
      },
    });
    await prisma.inventorySyncOutbox.deleteMany({ where: { connectionId } });
  });

  afterAll(async () => {
    await prisma.inventoryHold.deleteMany({ where: { resortId } });
    await prisma.oTAConnection.deleteMany({ where: { id: connectionId } });
    await prisma.room.deleteMany({ where: { resortId } });
    await prisma.ratePlan.deleteMany({ where: { resortId } });
    await prisma.roomType.deleteMany({ where: { id: roomTypeId } });
    if (channelId) await prisma.oTAChannel.deleteMany({ where: { id: channelId } });
    await prisma.resort.deleteMany({ where: { id: resortId } });
    await prisma.$disconnect();
  });

  it("writes the outbox atomically with inventory changes", async () => {
    const inventoryWhere = {
      resortId_roomTypeId_date: {
        resortId,
        roomTypeId,
        date: new Date("2032-01-02T00:00:00.000Z"),
      },
    };
    const before = await prisma.inventorySyncOutbox.count({ where: { connectionId } });

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.roomInventory.update({
          where: inventoryWhere,
          data: { availableCount: 0 },
        });
        throw new Error("rollback inventory mutation");
      }),
    ).rejects.toThrow("rollback inventory mutation");
    await expect(prisma.inventorySyncOutbox.count({ where: { connectionId } })).resolves.toBe(
      before,
    );

    await prisma.roomInventory.update({
      where: inventoryWhere,
      data: { availableCount: 0 },
    });
    const events = await prisma.inventorySyncOutbox.findMany({
      where: { connectionId },
      select: { eventType: true, payload: true },
    });
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe("inventory.changed");
    expect(events[0].payload).toMatchObject({ table: "room_inventory" });
    await prisma.inventorySyncOutbox.deleteMany({ where: { connectionId } });
  });

  it("serializes concurrent claims for one connection and processes events in order", async () => {
    await prisma.inventorySyncOutbox.deleteMany({ where: { connectionId } });
    const eventPayload = {
      table: "room_inventory",
      operation: "UPDATE",
      data: {
        room_type_id: roomTypeId,
        date: "2032-01-02",
        status: "open",
      },
      oldData: { status: "open" },
    };
    await prisma.inventorySyncOutbox.createMany({
      data: [
        {
          resortId,
          connectionId,
          eventKey: randomUUID(),
          eventType: "inventory.changed",
          source: "direct",
          payload: eventPayload,
        },
        {
          resortId,
          connectionId,
          eventKey: randomUUID(),
          eventType: "inventory.changed",
          source: "manual",
          payload: eventPayload,
        },
      ],
    });

    let markFirstCallStarted: () => void = () => undefined;
    let finishFirstCall: () => void = () => undefined;
    const firstCallStarted = new Promise<void>((resolve) => {
      markFirstCallStarted = resolve;
    });
    const firstCallGate = new Promise<void>((resolve) => {
      finishFirstCall = resolve;
    });
    let availabilityCalls = 0;
    const connector: OtaConnector = {
      channelCode,
      authenticate: async () => undefined,
      connectProperty: async (_context, property) => property,
      retrievePropertyDetails: async (context) => ({
        externalPropertyId: context.externalPropertyId,
        name: "test",
      }),
      retrieveRoomTypes: async () => [],
      retrieveRatePlans: async () => [],
      mapExternalRooms: async () => undefined,
      mapExternalRatePlans: async () => undefined,
      retrieveReservations: async () => [],
      receiveReservationEvent: async () => {
        throw new Error("Unused in this integration test");
      },
      importReservation: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      importReservationModification: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      importReservationCancellation: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      pushAvailability: async () => {
        availabilityCalls += 1;
        if (availabilityCalls === 1) {
          markFirstCallStarted();
          await firstCallGate;
        }
        return { accepted: 1, rejected: 0, completedAt: new Date().toISOString() };
      },
      pushRestrictions: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      pushRates: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      reconcileInventory: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      retrieveSynchronizationStatus: async () => ({ status: "unknown" }),
      handleApiError: () => ({ code: "unexpected", message: "unexpected", retryable: false }),
    };
    const registry = new OtaConnectorRegistry();
    registry.register(connector);
    const encryption = { decryptOtaSecret: () => "{}" };
    const service = new InventorySyncService(
      prisma,
      registry,
      encryption as unknown as SecretEncryptionService,
    );

    const firstWorker = service.processPendingOutbox();
    await firstCallStarted;
    await expect(service.processPendingOutbox()).resolves.toBe(0);
    finishFirstCall();
    await expect(firstWorker).resolves.toBe(1);
    await expect(service.processPendingOutbox()).resolves.toBe(1);

    const finalRows = await prisma.inventorySyncOutbox.findMany({
      where: { resortId, connectionId },
      orderBy: { createdAt: "asc" },
      select: { status: true },
    });
    expect(availabilityCalls).toBe(2);
    expect(finalRows.map((row) => row.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("recovers a stale processing lease instead of leaving the event stuck", async () => {
    const stale = await prisma.inventorySyncOutbox.create({
      data: {
        resortId,
        connectionId,
        eventKey: randomUUID(),
        eventType: "inventory.changed",
        source: "direct",
        status: "processing",
        updatedAt: new Date(Date.now() - 3 * 60_000),
        payload: {
          table: "room_inventory",
          operation: "UPDATE",
          data: { room_type_id: roomTypeId, date: "2032-01-02", status: "open" },
          oldData: { status: "open" },
        },
      },
    });
    const service = new InventorySyncService(prisma, new OtaConnectorRegistry(), {
      decryptOtaSecret: () => "{}",
    } as unknown as SecretEncryptionService);

    await expect(service.processPendingOutbox()).resolves.toBe(1);

    const recovered = await prisma.inventorySyncOutbox.findUniqueOrThrow({
      where: { id: stale.id },
    });
    expect(recovered.status).toBe("blocked");
    expect(recovered.attemptCount).toBe(1);
  });

  it("allows only one concurrent direct booking hold for the final room", async () => {
    const checkInDate = new Date(Date.now() + 30 * 86_400_000);
    checkInDate.setUTCHours(0, 0, 0, 0);
    const checkOutDate = new Date(checkInDate);
    checkOutDate.setUTCDate(checkOutDate.getUTCDate() + 1);
    const checkIn = checkInDate.toISOString().slice(0, 10);
    const checkOut = checkOutDate.toISOString().slice(0, 10);
    await prisma.roomInventory.create({
      data: {
        resortId,
        roomTypeId,
        date: checkInDate,
        totalCount: 1,
        availableCount: 1,
        soldCount: 0,
        blockedCount: 0,
      },
    });
    const service = new BookingService(
      prisma,
      {} as unknown as GuestIdentityService,
      { assertModuleEntitled: jest.fn() } as unknown as PlatformService,
    );
    const body = {
      resort: `sync-${resortId}`,
      checkIn,
      checkOut,
      adults: 2,
      children: 0,
      selections: [{ roomTypeId, ratePlanId, quantity: 1 }],
    };

    const results = await Promise.allSettled([
      service.createHold(body, undefined, randomUUID()),
      service.createHold(body, undefined, randomUUID()),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toBeDefined();
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(ConflictException);
    }
    const heldDays = await prisma.inventoryHoldDay.findMany({
      where: { resortId, roomTypeId, date: checkInDate },
    });
    expect(heldDays.reduce((sum, day) => sum + day.quantity, 0)).toBe(1);
  });
});
