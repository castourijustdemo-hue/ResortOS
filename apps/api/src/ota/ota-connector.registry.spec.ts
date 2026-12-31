import { OtaConnector } from "./ota-connector";
import { OtaConnectorRegistry } from "./ota-connector.registry";

describe("OtaConnectorRegistry", () => {
  it("accepts a test-only provider adapter through the shared contract", async () => {
    const reservationEvent = {
      externalEventId: "event-1",
      occurredAt: new Date().toISOString(),
      reservation: {
        externalReservationId: "reservation-1",
        externalPropertyId: "property-1",
        changeType: "new" as const,
        status: "confirmed",
        currency: "USD",
        total: 250,
        checkIn: "2030-01-01",
        checkOut: "2030-01-02",
        guest: { firstName: "Test", lastName: "Guest" },
        rooms: [
          {
            externalRoomId: "room-1",
            externalRatePlanId: "rate-1",
            quantity: 1,
            adults: 2,
            children: 0,
            total: 250,
          },
        ],
        rawPayload: {},
      },
    };
    const adapter = {
      channelCode: "test_channel",
      authenticate: async () => {},
      connectProperty: async (_context, property) => property,
      retrievePropertyDetails: async (context) => ({
        externalPropertyId: context.externalPropertyId,
        name: "Test property",
      }),
      retrieveRoomTypes: async () => [],
      retrieveRatePlans: async () => [],
      mapExternalRooms: async () => {},
      mapExternalRatePlans: async () => {},
      retrieveReservations: async () => [],
      receiveReservationEvent: async () => reservationEvent,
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
      pushAvailability: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      pushRates: async () => ({ accepted: 1, rejected: 0, completedAt: new Date().toISOString() }),
      pushRestrictions: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      reconcileInventory: async () => ({
        accepted: 1,
        rejected: 0,
        completedAt: new Date().toISOString(),
      }),
      retrieveSynchronizationStatus: async () => ({ status: "idle" }),
      handleApiError: () => ({ code: "TEST_ERROR", message: "test failure", retryable: false }),
    } satisfies OtaConnector;
    const registry = new OtaConnectorRegistry();

    registry.register(adapter);

    expect(registry.get("test_channel")).toBe(adapter);
    expect(() => registry.register(adapter)).toThrow(
      "An OTA connector is already registered for test_channel",
    );
  });
});
