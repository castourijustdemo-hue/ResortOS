import { BadGatewayException } from "@nestjs/common";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import { OtaConnector, OtaConnectorContext } from "./ota-connector";
import { OtaConnectorRegistry } from "./ota-connector.registry";
import { InventorySyncService } from "./inventory-sync.service";

describe("InventorySyncService", () => {
  const event = {
    id: "outbox-a",
    resortId: "resort-a",
    connectionId: "connection-a",
    eventKey: "event-key-a",
    eventType: "inventory.changed",
    source: "direct",
    payload: {
      table: "room_inventory",
      operation: "UPDATE",
      data: { room_type_id: "room-type-a", date: "2030-01-02", status: "open" },
      oldData: { status: "closed" },
    },
    attemptCount: 1,
  };
  const tx = {
    roomInventory: { findUnique: jest.fn() },
    room: { count: jest.fn() },
    bookingItem: { aggregate: jest.fn() },
    inventoryHoldDay: { aggregate: jest.fn() },
    inventorySyncOutbox: { update: jest.fn() },
    oTASyncLog: { update: jest.fn(), create: jest.fn() },
    oTAErrorQueue: { create: jest.fn() },
  };
  const prisma = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn(async (work: unknown) => {
      if (typeof work === "function") {
        return (work as (client: typeof tx) => Promise<unknown>)(tx);
      }
      return Promise.all(work as Promise<unknown>[]);
    }),
    oTAConnection: { findFirst: jest.fn() },
    oTASyncLog: { create: jest.fn() },
    oTARoomMapping: { findMany: jest.fn() },
    roomInventory: { findUnique: jest.fn() },
    room: { count: jest.fn() },
    bookingItem: { aggregate: jest.fn() },
    inventoryHoldDay: { aggregate: jest.fn() },
    inventorySyncOutbox: { update: jest.fn() },
    oTAErrorQueue: { create: jest.fn() },
  };
  const encryption = { decryptOtaSecret: jest.fn().mockReturnValue("{}") };
  let connector: jest.Mocked<OtaConnector>;
  let registry: OtaConnectorRegistry;
  let service: InventorySyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    connector = {
      channelCode: "booking_com",
      authenticate: jest.fn(),
      connectProperty: jest.fn(),
      retrievePropertyDetails: jest.fn(),
      retrieveRoomTypes: jest.fn(),
      retrieveRatePlans: jest.fn(),
      mapExternalRooms: jest.fn(),
      mapExternalRatePlans: jest.fn(),
      retrieveReservations: jest.fn(),
      receiveReservationEvent: jest.fn(),
      importReservation: jest.fn(),
      importReservationModification: jest.fn(),
      importReservationCancellation: jest.fn(),
      pushAvailability: jest.fn().mockResolvedValue({
        accepted: 1,
        rejected: 0,
        completedAt: "2030-01-01T00:00:00.000Z",
      }),
      pushRates: jest.fn(),
      pushRestrictions: jest.fn().mockResolvedValue({
        accepted: 1,
        rejected: 0,
        completedAt: "2030-01-01T00:00:00.000Z",
      }),
      reconcileInventory: jest.fn(),
      retrieveSynchronizationStatus: jest.fn(),
      handleApiError: jest.fn().mockReturnValue({
        code: "provider_error",
        message: "provider unavailable",
        retryable: true,
      }),
    };
    registry = new OtaConnectorRegistry();
    registry.register(connector);
    service = new InventorySyncService(
      prisma as unknown as PrismaService,
      registry,
      encryption as unknown as SecretEncryptionService,
    );
    prisma.$queryRaw.mockResolvedValue([event]);
    prisma.oTAConnection.findFirst.mockResolvedValue({
      id: event.connectionId,
      resortId: event.resortId,
      credentialsEncrypted: "encrypted",
      channel: { code: "booking_com", name: "Booking.com" },
    });
    prisma.oTASyncLog.create.mockResolvedValue({ id: "sync-log-a" });
    prisma.oTARoomMapping.findMany.mockResolvedValue([
      {
        roomTypeId: "room-type-a",
        externalRoomId: "external-room-a",
        property: { externalPropertyId: "external-property-a" },
      },
    ]);
    tx.roomInventory.findUnique.mockResolvedValue({
      totalCount: 5,
      availableCount: 99,
      blockedCount: 1,
      status: "open",
      date: new Date("2030-01-02T00:00:00.000Z"),
    });
    tx.room.count.mockResolvedValue(5);
    tx.bookingItem.aggregate.mockResolvedValue({ _sum: { quantity: 2 } });
    tx.inventoryHoldDay.aggregate.mockResolvedValue({ _sum: { quantity: 1 } });
    tx.inventorySyncOutbox.update.mockResolvedValue({});
    tx.oTASyncLog.update.mockResolvedValue({});
    tx.oTAErrorQueue.create.mockResolvedValue({});
  });

  it("pushes a fresh availability snapshot and does not trust stale cached availability", async () => {
    await expect(service.processPendingOutbox()).resolves.toBe(1);

    expect(connector.pushAvailability).toHaveBeenCalledWith(
      expect.objectContaining<OtaConnectorContext>({
        resortId: "resort-a",
        connectionId: "connection-a",
        externalPropertyId: "external-property-a",
        credentials: {},
        idempotencyKey: "event-key-a",
      }),
      [{ externalRoomId: "external-room-a", date: "2030-01-02", availableCount: 1 }],
    );
    expect(connector.pushRestrictions).toHaveBeenCalledWith(expect.any(Object), [
      { externalRoomId: "external-room-a", date: "2030-01-02", closed: false },
    ]);
    expect(prisma.inventorySyncOutbox.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: event.id },
        data: expect.objectContaining({ status: "succeeded" }),
      }),
    );
  });

  it("schedules transient provider failures with exponential backoff", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
    prisma.$queryRaw.mockResolvedValue([{ ...event, attemptCount: 2 }]);
    connector.pushAvailability.mockRejectedValue(new Error("network timeout"));

    await service.processPendingOutbox();

    expect(tx.inventorySyncOutbox.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: event.id },
        data: expect.objectContaining({
          status: "retry_wait",
          nextAttemptAt: new Date("2030-01-01T00:00:04.000Z"),
        }),
      }),
    );
    expect(prisma.oTAErrorQueue.create).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it("blocks rather than simulating delivery when there is no approved connector", async () => {
    registry = new OtaConnectorRegistry();
    service = new InventorySyncService(
      prisma as unknown as PrismaService,
      registry,
      encryption as unknown as SecretEncryptionService,
    );

    await service.processPendingOutbox();

    expect(tx.inventorySyncOutbox.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: event.id },
        data: expect.objectContaining({ status: "blocked" }),
      }),
    );
    expect(connector.pushAvailability).not.toHaveBeenCalled();
    expect(tx.oTAErrorQueue.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "blocked" }),
      }),
    );
  });

  it("claims outbox rows with SKIP LOCKED and safely handles concurrent empty claims", async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await expect(
      Promise.all([service.processPendingOutbox(), service.processPendingOutbox()]),
    ).resolves.toEqual([0, 0]);

    const [claimQuery] = prisma.$queryRaw.mock.calls[0];
    expect(String(claimQuery)).toContain("FOR UPDATE SKIP LOCKED");
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it("marks provider-rejected updates as failed instead of claiming success", async () => {
    connector.pushAvailability.mockResolvedValue({
      accepted: 0,
      rejected: 1,
      completedAt: "2030-01-01T00:00:00.000Z",
    });
    connector.handleApiError.mockReturnValue({
      code: "rejected",
      message: new BadGatewayException("rejected").message,
      retryable: false,
    });

    await service.processPendingOutbox();

    expect(tx.inventorySyncOutbox.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "failed" }),
      }),
    );
    expect(tx.oTAErrorQueue.create).toHaveBeenCalled();
  });
});
