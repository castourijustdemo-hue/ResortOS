import { BadGatewayException, ServiceUnavailableException } from "@nestjs/common";
import { BookingComClient } from "./booking-com.client";

describe("BookingComClient", () => {
  const credentials = {
    clientId: "test-client",
    clientSecret: "test-secret",
    environment: "test" as const,
  };
  let client: BookingComClient;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    client = new BookingComClient();
    fetchMock = jest.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it("uses token authentication then checks the linked property with a read-only request", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ jwt: "short-lived-token" })))
      .mockResolvedValueOnce(
        new Response('<rooms><room room_id="101"/><room room_id="102"/></rooms>'),
      );

    await expect(client.verifyTestProperty(credentials, "12345")).resolves.toEqual({
      propertyId: "12345",
      roomCount: 2,
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://connectivity-authentication.booking.com/token-based-authentication/exchange",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ client_id: "test-client", client_secret: "test-secret" }),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://supply-xml.booking.com/hotels/xml/rooms",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer short-lived-token" }),
        body: "<request><hotel_id>12345</hotel_id></request>",
      }),
    );
  });

  it("does not allow production credentials through the test verification endpoint", async () => {
    await expect(
      client.verifyTestProperty({ ...credentials, environment: "production" }, "12345"),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed or provider-error XML instead of reporting successful access", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ jwt: "short-lived-token" })))
      .mockResolvedValueOnce(
        new Response("<response><Errors><Error>Denied</Error></Errors></response>"),
      );

    await expect(client.verifyTestProperty(credentials, "12345")).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it("rejects non-numeric property identifiers before making a provider request", async () => {
    await expect(client.verifyTestProperty(credentials, "property-123")).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
