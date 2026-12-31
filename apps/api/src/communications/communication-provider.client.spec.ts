import { CommunicationProviderClient, ProviderMessage } from "./communication-provider.client";

describe("CommunicationProviderClient", () => {
  let client: CommunicationProviderClient;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    client = new CommunicationProviderClient();
    fetchSpy = jest.spyOn(global, "fetch");
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("sends WhatsApp using an approved provider template", async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ messages: [{ id: "wamid.123", message_status: "accepted" }] }),
        {
          status: 200,
        },
      ),
    );
    const message: ProviderMessage = {
      channel: "whatsapp",
      recipient: "15551234567",
      body: "Booking CR-123",
      credentials: {
        accessToken: "test-access-token",
        phoneNumberId: "phone-id",
        graphApiVersion: "v22.0",
      },
      whatsappTemplateName: "booking_confirmation",
      whatsappLocale: "en_US",
      whatsappParameters: ["Ada", "CR-123"],
    };

    await expect(client.send(message, "meta")).resolves.toEqual({
      messageId: "wamid.123",
      status: "accepted",
    });
    const [, request] = fetchSpy.mock.calls[0];
    expect(request?.method).toBe("POST");
    const payload = JSON.parse(String(request?.body));
    expect(payload).toEqual(
      expect.objectContaining({
        messaging_product: "whatsapp",
        to: "15551234567",
        type: "template",
        template: expect.objectContaining({
          name: "booking_confirmation",
          language: { code: "en_US" },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: "Ada" },
                { type: "text", text: "CR-123" },
              ],
            },
          ],
        }),
      }),
    );
  });

  it("sends SMS with Twilio and a delivery callback", async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ sid: "SM123", status: "queued" }), { status: 201 }),
    );
    await expect(
      client.send(
        {
          channel: "sms",
          recipient: "+15551234567",
          body: "Booking confirmed",
          credentials: {
            accountSid: "AC123",
            authToken: "test-auth-token",
            fromNumber: "+15557654321",
          },
          statusCallbackUrl:
            "https://api.example.test/api/v1/communications/webhooks/twilio/status/123",
        },
        "twilio",
      ),
    ).resolves.toEqual({ messageId: "SM123", status: "queued" });
    const [, request] = fetchSpy.mock.calls[0];
    const body = new URLSearchParams(String(request?.body));
    expect(body.get("To")).toBe("+15551234567");
    expect(body.get("From")).toBe("+15557654321");
    expect(body.get("StatusCallback")).toContain("/webhooks/twilio/status/123");
  });

  it("does not report success when the provider rejects a request", async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ message: "Invalid sender", code: 21606 }), { status: 400 }),
    );

    await expect(
      client.send(
        {
          channel: "sms",
          recipient: "+15551234567",
          body: "Booking confirmed",
          credentials: {
            accountSid: "AC123",
            authToken: "test-auth-token",
            fromNumber: "+15557654321",
          },
        },
        "twilio",
      ),
    ).rejects.toThrow("Twilio SMS request failed (400/21606): Invalid sender");
  });

  it("requires a WhatsApp template rather than sending free-form business messages", async () => {
    await expect(
      client.send(
        {
          channel: "whatsapp",
          recipient: "15551234567",
          body: "Business message",
          credentials: {
            accessToken: "test-access-token",
            phoneNumberId: "phone-id",
            graphApiVersion: "v22.0",
          },
        },
        "meta",
      ),
    ).rejects.toThrow("An approved WhatsApp template is required");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
