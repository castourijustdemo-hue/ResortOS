import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import { OtaConnectorRegistry } from "./ota-connector.registry";
import { OtaService } from "./ota.service";
import { BookingComClient } from "./booking-com.client";

describe("OtaService", () => {
  const transaction = {
    oTAProperty: { findFirst: jest.fn() },
    oTAConnection: { update: jest.fn() },
    oTASyncLog: { update: jest.fn() },
    auditLog: { create: jest.fn() },
    roomType: { findFirst: jest.fn() },
  };
  const prisma = {
    oTAChannel: { findMany: jest.fn(), findFirst: jest.fn() },
    oTAConnection: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    oTASyncLog: { upsert: jest.fn(), create: jest.fn(), update: jest.fn() },
    auditLog: { create: jest.fn() },
    roomType: { findMany: jest.fn() },
    ratePlan: { findMany: jest.fn() },
    $transaction: jest.fn((callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction),
    ),
  };
  const encryption = {
    encryptOtaSecret: jest.fn().mockReturnValue("encrypted-credentials"),
    decryptOtaSecret: jest.fn().mockReturnValue(
      JSON.stringify({
        clientId: "test-client",
        clientSecret: "test-secret",
        environment: "test",
      }),
    ),
  };
  const bookingCom = { verifyTestProperty: jest.fn() };
  let service: OtaService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.oTAConnection.findFirst.mockResolvedValue({
      id: "connection-a",
      status: "awaiting_partner_access",
      channel: { code: "booking_com", name: "Booking.com" },
    });
    service = new OtaService(
      prisma as unknown as PrismaService,
      new OtaConnectorRegistry(),
      encryption as unknown as SecretEncryptionService,
      bookingCom as unknown as BookingComClient,
    );
  });

  it("scopes connection lists to the authenticated resort and omits credentials", async () => {
    prisma.oTAConnection.findMany.mockResolvedValue([]);

    await service.listConnections("resort-a");

    expect(prisma.oTAConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { resortId: "resort-a", deletedAt: null },
        select: expect.not.objectContaining({ credentialsEncrypted: true }),
      }),
    );
  });

  it("does not allow a mapping-options query to reveal another resort's connection", async () => {
    prisma.oTAConnection.findFirst.mockResolvedValue(null);

    await expect(service.listMappingOptions("resort-a", "connection-b")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.oTAConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "connection-b", resortId: "resort-a", deletedAt: null },
      }),
    );
    expect(prisma.roomType.findMany).not.toHaveBeenCalled();
    expect(prisma.ratePlan.findMany).not.toHaveBeenCalled();
  });

  it("does not map another resort's external property to a local room type", async () => {
    transaction.oTAProperty.findFirst.mockResolvedValue(null);
    transaction.roomType.findFirst.mockResolvedValue({ id: "room-type-a" });

    await expect(
      service.createRoomMapping("resort-a", "staff-a", "connection-a", {
        propertyId: "property-b",
        roomTypeId: "room-type-a",
        externalRoomId: "external-room",
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(transaction.oTAProperty.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "property-b",
          resortId: "resort-a",
          connectionId: "connection-a",
          status: { not: "archived" },
        },
      }),
    );
  });

  it("records manual sync attempts as unavailable and never claims provider success", async () => {
    prisma.oTAConnection.findFirst.mockResolvedValue({
      id: "connection-a",
      status: "awaiting_partner_access",
      channel: { code: "booking_com", name: "Booking.com" },
    });
    prisma.oTASyncLog.upsert.mockResolvedValue({ syncType: "availability" });

    await expect(
      service.requestManualSync("resort-a", "connection-a", "availability", "sync-key-1"),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.oTASyncLog.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          resortId: "resort-a",
          connectionId: "connection-a",
          syncType: "availability",
          status: "unavailable",
          idempotencyKey: "sync-key-1",
        }),
      }),
    );
  });

  it("requires an idempotency key before attempting a manual sync", async () => {
    await expect(
      service.requestManualSync("resort-a", "connection-a", "availability"),
    ).rejects.toThrow("Idempotency-Key is required");
    expect(prisma.oTAConnection.findFirst).not.toHaveBeenCalled();
  });

  it("encrypts Booking.com credentials per resort and never returns the secret", async () => {
    prisma.oTAConnection.update.mockResolvedValue({
      id: "connection-a",
      status: "credentials_configured",
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    });

    const result = await service.configureConnectionCredentials(
      "resort-a",
      "staff-a",
      "connection-a",
      {
        clientId: "test-client",
        clientSecret: "test-secret",
        environment: "test",
      },
    );

    expect(encryption.encryptOtaSecret).toHaveBeenCalledWith(
      JSON.stringify({
        clientId: "test-client",
        clientSecret: "test-secret",
        environment: "test",
      }),
    );
    expect(transaction.oTAConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          credentialsEncrypted: "encrypted-credentials",
          status: "credentials_configured",
        },
      }),
    );
    expect(result).not.toHaveProperty("clientSecret");
    expect(result).not.toHaveProperty("credentialsEncrypted");
  });

  it("requires the explicit test gate and a property scoped to the resort", async () => {
    const previous = process.env.BOOKING_COM_TEST_CONNECTION_ENABLED;
    delete process.env.BOOKING_COM_TEST_CONNECTION_ENABLED;
    await expect(
      service.testBookingComConnection("resort-a", "staff-a", "connection-a", "property-a"),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.oTAConnection.findFirst).not.toHaveBeenCalled();
    if (previous === undefined) delete process.env.BOOKING_COM_TEST_CONNECTION_ENABLED;
    else process.env.BOOKING_COM_TEST_CONNECTION_ENABLED = previous;
  });

  it("verifies and audits only a test property after decrypting its connection credentials", async () => {
    const previous = process.env.BOOKING_COM_TEST_CONNECTION_ENABLED;
    process.env.BOOKING_COM_TEST_CONNECTION_ENABLED = "true";
    prisma.oTAConnection.findFirst.mockResolvedValue({
      id: "connection-a",
      status: "credentials_configured",
      credentialsEncrypted: "encrypted-credentials",
      channel: { code: "booking_com", name: "Booking.com" },
      properties: [{ id: "property-a", externalPropertyId: "12345" }],
    });
    prisma.oTASyncLog.create.mockResolvedValue({ id: "sync-log-a" });
    bookingCom.verifyTestProperty.mockResolvedValue({ propertyId: "12345", roomCount: 2 });
    transaction.oTAConnection.update.mockResolvedValue({});
    transaction.oTASyncLog.update.mockResolvedValue({});
    transaction.auditLog.create.mockResolvedValue({});

    try {
      await expect(
        service.testBookingComConnection("resort-a", "staff-a", "connection-a", "property-a"),
      ).resolves.toMatchObject({
        connectionId: "connection-a",
        status: "test_verified",
        propertyId: "12345",
        roomCount: 2,
      });
    } finally {
      if (previous === undefined) delete process.env.BOOKING_COM_TEST_CONNECTION_ENABLED;
      else process.env.BOOKING_COM_TEST_CONNECTION_ENABLED = previous;
    }

    expect(bookingCom.verifyTestProperty).toHaveBeenCalledWith(
      {
        clientId: "test-client",
        clientSecret: "test-secret",
        environment: "test",
      },
      "12345",
    );
    expect(transaction.oTAConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "test_verified" } }),
    );
  });
});
