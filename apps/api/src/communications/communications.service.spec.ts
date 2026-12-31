import { ForbiddenException } from "@nestjs/common";
import { createHmac } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PlatformService } from "../platform/platform.service";
import { CommunicationProviderClient } from "./communication-provider.client";
import { CommunicationsService } from "./communications.service";

describe("CommunicationsService", () => {
  let service: CommunicationsService;
  const prisma = {
    communicationConfig: { findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn() },
    guest: { findFirst: jest.fn(), findMany: jest.fn() },
    guestCommunicationConsent: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    messageTemplate: { findFirst: jest.fn(), findMany: jest.fn() },
    notification: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    resort: { findFirst: jest.fn(), findMany: jest.fn() },
    booking: { findFirst: jest.fn(), findMany: jest.fn() },
    payment: { findFirst: jest.fn(), findMany: jest.fn() },
    serviceRequest: { findFirst: jest.fn() },
    userRole: { findMany: jest.fn() },
    auditLog: { create: jest.fn(), findMany: jest.fn() },
  };
  const queue = { add: jest.fn() };
  const encryption = {
    encryptCommunicationSecret: jest.fn().mockReturnValue("encrypted"),
    decryptCommunicationSecret: jest.fn().mockReturnValue(
      JSON.stringify({
        accountSid: "AC123",
        authToken: "test-auth-token",
        fromNumber: "+15557654321",
      }),
    ),
  };
  const provider = { send: jest.fn() };
  const previousPublicUrl = process.env.COMMUNICATION_PUBLIC_API_URL;
  const previousSessionSecret = process.env.SESSION_SECRET;

  beforeAll(() => {
    process.env.COMMUNICATION_PUBLIC_API_URL = "https://api.example.test";
    process.env.SESSION_SECRET = "test-session-secret-with-more-than-thirty-two-characters";
  });

  afterAll(() => {
    if (previousPublicUrl === undefined) delete process.env.COMMUNICATION_PUBLIC_API_URL;
    else process.env.COMMUNICATION_PUBLIC_API_URL = previousPublicUrl;
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.GUEST_REQUEST_ALERTS_ENABLED;
    delete process.env.GUEST_REQUEST_ALERT_EMAIL_ENABLED;
    delete process.env.GUEST_REQUEST_ALERT_WHATSAPP_ENABLED;
    delete process.env.GUEST_REQUEST_ALERT_WHATSAPP_RECIPIENTS_JSON;
    service = new CommunicationsService(
      prisma as unknown as PrismaService,
      encryption as unknown as SecretEncryptionService,
      provider as unknown as CommunicationProviderClient,
      queue as never,
      {
        assertModuleEntitled: jest.fn().mockResolvedValue(undefined),
      } as unknown as PlatformService,
    );
    prisma.auditLog.create.mockResolvedValue({});
    prisma.notification.findUnique.mockResolvedValue(null);
    prisma.notification.create.mockResolvedValue({
      id: "notification-1",
      maxAttempts: 5,
      status: "queued",
    });
    prisma.communicationConfig.findUnique.mockResolvedValue({ enabled: true });
    queue.add.mockResolvedValue({});
  });

  it("blocks marketing messages without channel-specific consent", async () => {
    prisma.guest.findFirst.mockResolvedValue({
      id: "guest-1",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.test",
      phone: "+15551234567",
      preferredLanguage: "en",
      preference: { marketingConsent: true },
    });

    prisma.messageTemplate.findFirst.mockResolvedValue({
      id: "template-1",
      channel: "email",
      code: "summer_offer",
      category: "marketing",
      locale: "en",
      subject: "A summer offer for {{guest.firstName}}",
      body: "Hello {{guest.firstName}}",
      providerTemplateName: null,
      approvalStatus: "not_required",
    });
    prisma.guestCommunicationConsent.findFirst.mockResolvedValue(null);

    await expect(
      service.sendManual(
        "resort-1",
        "staff-1",
        {
          guestId: "guest-1",
          channel: "email",
          templateCode: "summer_offer",
          locale: "en",
        },
        "message-key-1",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("queues a resort-scoped request email for active staff allowed to read bookings", async () => {
    process.env.GUEST_REQUEST_ALERTS_ENABLED = "true";
    prisma.serviceRequest.findFirst.mockResolvedValue({
      id: "request-1",
      resortId: "resort-1",
      requestType: "housekeeping",
      details: { item: "Extra towels" },
      guest: { firstName: "Ada", lastName: "Lovelace" },
      booking: { reference: "CR-123" },
      resort: { name: "Coastal Resort", slug: "coastal-resort" },
    });
    prisma.userRole.findMany.mockResolvedValue([
      { user: { email: "staff@example.test" } },
      { user: { email: "staff@example.test" } },
    ]);

    await expect(service.enqueueGuestRequestAlerts("request-1")).resolves.toBe(1);

    expect(prisma.userRole.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resortId: "resort-1",
          status: "active",
          role: expect.objectContaining({
            permissions: {
              some: { permission: { code: "bookings.read", status: "active" } },
            },
          }),
        }),
      }),
    );
    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-1",
          channel: "email",
          recipient: "staff@example.test",
          category: "operational",
          body: expect.stringContaining("CR-123"),
        }),
      }),
    );
    expect(queue.add).toHaveBeenCalledWith(
      "deliver",
      { notificationId: "notification-1" },
      expect.objectContaining({ jobId: "notification-1" }),
    );
  });

  it("queues WhatsApp alerts only to the configured resort number and approved template", async () => {
    process.env.GUEST_REQUEST_ALERTS_ENABLED = "true";
    process.env.GUEST_REQUEST_ALERT_EMAIL_ENABLED = "false";
    process.env.GUEST_REQUEST_ALERT_WHATSAPP_ENABLED = "true";
    process.env.GUEST_REQUEST_ALERT_WHATSAPP_RECIPIENTS_JSON =
      '{"coastal-resort":["+15551234567"]}';
    process.env.GUEST_REQUEST_ALERT_WHATSAPP_TEMPLATE_CODE = "guest_service_request_alert";
    process.env.GUEST_REQUEST_ALERT_WHATSAPP_LOCALE = "en_US";
    prisma.serviceRequest.findFirst.mockResolvedValue({
      id: "request-2",
      resortId: "resort-1",
      requestType: "complaint",
      details: { subject: "Noise", message: "There was noise overnight." },
      guest: { firstName: "Ada", lastName: "Lovelace" },
      booking: { reference: "CR-456" },
      resort: { name: "Coastal Resort", slug: "coastal-resort" },
    });
    prisma.messageTemplate.findFirst.mockResolvedValue({
      id: "template-1",
      channel: "whatsapp",
      code: "guest_service_request_alert",
      category: "operational",
      locale: "en_US",
      body: "{{resortName}}: new {{requestType}} for {{bookingReference}}",
      providerTemplateName: "guest_service_request_alert",
      approvalStatus: "approved",
    });

    await expect(service.enqueueGuestRequestAlerts("request-2")).resolves.toBe(1);

    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channel: "whatsapp",
          recipient: "15551234567",
          locale: "en_US",
          payload: {
            whatsappTemplateName: "guest_service_request_alert",
            whatsappParameters: ["Coastal Resort", "complaint", "CR-456"],
          },
        }),
      }),
    );
  });

  it("queues consented marketing email with a signed unsubscribe link", async () => {
    prisma.guest.findFirst.mockResolvedValue({
      id: "guest-1",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.test",
      phone: "+15551234567",
      preferredLanguage: "en",
      preference: { marketingConsent: false },
    });
    prisma.messageTemplate.findFirst.mockResolvedValue({
      id: "template-1",
      channel: "email",
      code: "summer_offer",
      category: "marketing",
      locale: "en",
      subject: "A summer offer for {{guest.firstName}}",
      body: "Hello {{guest.firstName}}",
      providerTemplateName: null,
      approvalStatus: "not_required",
    });
    prisma.guestCommunicationConsent.findFirst.mockResolvedValue({ granted: true });
    prisma.resort.findFirst.mockResolvedValue({ name: "Coastal Resort", timezone: "UTC" });

    await service.sendManual(
      "resort-1",
      "staff-1",
      {
        guestId: "guest-1",
        channel: "email",
        templateCode: "summer_offer",
        locale: "en",
      },
      "message-key-2",
    );

    const savedMessage = prisma.notification.create.mock.calls[0][0].data;
    expect(savedMessage.body).toContain(
      "Unsubscribe: https://api.example.test/api/v1/communications/unsubscribe?token=",
    );
    expect(savedMessage.payload.unsubscribeUrl).toContain("communications/unsubscribe?token=");
    expect(queue.add).toHaveBeenCalledWith(
      "deliver",
      { notificationId: "notification-1" },
      expect.objectContaining({ jobId: "notification-1", attempts: 5 }),
    );
  });

  it("suppresses queued marketing if consent is withdrawn before delivery", async () => {
    prisma.notification.findFirst.mockResolvedValue({
      id: "notification-1",
      resortId: "resort-1",
      guestId: "guest-1",
      channel: "sms",
      status: "queued",
      marketing: true,
      maxAttempts: 5,
      payload: {},
      template: null,
    });
    prisma.guestCommunicationConsent.findFirst.mockResolvedValue({ granted: false });

    await service.processDelivery("notification-1", 1);

    expect(prisma.notification.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "notification-1" },
        data: expect.objectContaining({ status: "suppressed" }),
      }),
    );
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("records Twilio STOP only after validating the signed webhook", async () => {
    const body = { To: "+15557654321", From: "+15551234567", Body: "STOP" };
    const url = "https://api.example.test/api/v1/communications/webhooks/twilio/inbound";
    const params = Object.keys(body)
      .sort()
      .map((key) => `${key}${body[key as keyof typeof body]}`)
      .join("");
    const signature = createHmac("sha1", "test-auth-token")
      .update(`${url}${params}`)
      .digest("base64");
    prisma.communicationConfig.findMany.mockResolvedValue([
      {
        resortId: "resort-1",
        senderId: "+15557654321",
        credentialsEncrypted: "encrypted",
      },
    ]);
    prisma.guest.findFirst.mockResolvedValue({ id: "guest-1" });
    prisma.guestCommunicationConsent.create.mockResolvedValue({});

    await expect(service.handleTwilioInbound(body, signature)).resolves.toEqual({
      received: true,
      optedOut: true,
    });
    expect(prisma.guestCommunicationConsent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          resortId: "resort-1",
          guestId: "guest-1",
          channel: "sms",
          purpose: "marketing",
          granted: false,
          source: "twilio_keyword",
        }),
      }),
    );
  });

  it("records provider acceptance as sent, not delivered", async () => {
    prisma.notification.findFirst.mockResolvedValue({
      id: "notification-1",
      resortId: "resort-1",
      guestId: "guest-1",
      channel: "sms",
      status: "queued",
      marketing: false,
      recipient: "+15551234567",
      body: "Your reservation is confirmed",
      subject: null,
      locale: "en",
      maxAttempts: 5,
      payload: {},
      template: null,
    });
    prisma.communicationConfig.findUnique.mockResolvedValue({
      enabled: true,
      provider: "twilio",
      credentialsEncrypted: "encrypted",
      senderName: null,
      senderAddress: null,
      senderId: "+15557654321",
    });
    provider.send.mockResolvedValue({ messageId: "SM123", status: "queued" });

    await service.processDelivery("notification-1", 1);

    expect(prisma.notification.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: "notification-1" },
        data: expect.objectContaining({
          status: "sent",
          providerMessageId: "SM123",
          sentAt: expect.any(Date),
        }),
      }),
    );
  });

  it("records a provider failure for retry without claiming delivery", async () => {
    prisma.notification.findFirst.mockResolvedValue({
      id: "notification-1",
      resortId: "resort-1",
      guestId: "guest-1",
      channel: "sms",
      status: "queued",
      marketing: false,
      recipient: "+15551234567",
      body: "Your reservation is confirmed",
      subject: null,
      locale: "en",
      maxAttempts: 5,
      payload: {},
      template: null,
    });
    prisma.communicationConfig.findUnique.mockResolvedValue({
      enabled: true,
      provider: "twilio",
      credentialsEncrypted: "encrypted",
      senderName: null,
      senderAddress: null,
      senderId: "+15557654321",
    });
    provider.send.mockRejectedValue(new Error("provider unavailable"));

    await expect(service.processDelivery("notification-1", 1)).rejects.toThrow(
      "provider unavailable",
    );
    expect(prisma.notification.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "retrying",
          lastError: "provider unavailable",
          nextAttemptAt: expect.any(Date),
        }),
      }),
    );
  });
});
