import { Prisma } from "@prisma/client";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import { PaymentProviderClient } from "./payment-provider.client";
import { PaymentsService } from "./payments.service";

describe("PaymentsService webhooks", () => {
  const payment = {
    id: "00000000-0000-4000-8000-000000000001",
    resortId: "resort-a",
    bookingId: "booking-a",
    gatewayConfigId: "gateway-a",
    provider: "razorpay",
    providerReference: "plink-1",
    gatewayPaymentId: null,
    gatewayOrderId: null,
    status: "pending",
    currency: "INR",
    amount: new Prisma.Decimal("100.00"),
    paidAt: null,
  };
  let service: PaymentsService;
  let tx: {
    paymentWebhookEvent: { create: jest.Mock; update: jest.Mock };
    payment: { findFirst: jest.Mock; update: jest.Mock; findMany: jest.Mock };
    refund: { findFirst: jest.Mock; update: jest.Mock; create: jest.Mock; findMany: jest.Mock };
    booking: { findFirst: jest.Mock; updateMany: jest.Mock };
    auditLog: { create: jest.Mock };
  };
  let gateway: PaymentProviderClient;
  let prisma: { paymentGatewayConfig: { findFirst: jest.Mock }; $transaction: jest.Mock };

  beforeEach(() => {
    tx = {
      paymentWebhookEvent: {
        create: jest.fn().mockResolvedValue({ id: "webhook-event" }),
        update: jest.fn().mockResolvedValue({}),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue(payment),
        update: jest.fn().mockResolvedValue(payment),
        findMany: jest.fn().mockResolvedValue([{ amount: payment.amount, status: "succeeded" }]),
      },
      refund: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({ id: "refund-local" }),
        create: jest.fn().mockResolvedValue({ id: "refund-local" }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      booking: {
        findFirst: jest.fn().mockResolvedValue({ total: new Prisma.Decimal("100.00") }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      paymentGatewayConfig: {
        findFirst: jest.fn().mockResolvedValue({
          id: "gateway-a",
          resortId: "resort-a",
          provider: "razorpay",
          webhookSecretEncrypted: "encrypted",
        }),
      },
      $transaction: jest.fn((work: (transaction: typeof tx) => Promise<unknown>) => work(tx)),
    };
    gateway = new PaymentProviderClient();
    jest.spyOn(gateway, "parseWebhook").mockResolvedValue({});
    service = new PaymentsService(
      prisma as unknown as PrismaService,
      {
        decryptPaymentSecret: jest.fn().mockReturnValue("secret"),
      } as unknown as SecretEncryptionService,
      gateway,
    );
  });

  async function sendWebhook(body: Record<string, unknown>) {
    jest.spyOn(gateway, "parseWebhook").mockResolvedValue(body);
    return service.handleWebhook("gateway-a", Buffer.from(JSON.stringify(body)), {
      "x-razorpay-signature": "verified",
      "x-razorpay-event-id": String(body.id ?? "event-1"),
    });
  }

  it.each([
    ["payment.captured", "captured", "succeeded"],
    ["payment.failed", "failed", "failed"],
    ["payment_link.expired", "expired", "cancelled"],
    ["payment_link.created", "created", "pending"],
  ])("normalizes %s provider status", async (event, providerStatus, expectedStatus) => {
    const body = {
      id: `event-${event}`,
      event,
      payload: {
        payment_link: {
          entity: {
            id: "plink-1",
            reference_id: payment.id,
            status: providerStatus,
          },
        },
        payment: {
          entity: {
            id: "pay-1",
            amount: 10000,
            currency: "INR",
            status: providerStatus,
            notes: { payment_id: payment.id },
          },
        },
      },
    };

    await sendWebhook(body);

    expect(tx.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: expectedStatus }),
      }),
    );
  });

  it("records a duplicate event without applying its payment update twice", async () => {
    tx.paymentWebhookEvent.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Duplicate event", {
        code: "P2002",
        clientVersion: "6.19.3",
      }),
    );

    await expect(
      sendWebhook({ id: "event-duplicate", event: "payment.captured" }),
    ).resolves.toEqual({
      received: true,
      duplicate: true,
    });
    expect(tx.payment.update).not.toHaveBeenCalled();
  });

  it("applies a provider-reported partial refund to the matching local refund", async () => {
    tx.refund.findFirst.mockResolvedValue({ id: "refund-local" });
    const body = {
      id: "event-refund",
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd-1",
            amount: 2500,
            currency: "INR",
            status: "processed",
            payment_id: "pay-1",
            notes: { refund_id: "00000000-0000-4000-8000-000000000002" },
          },
        },
      },
    };

    await sendWebhook(body);

    expect(tx.refund.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resortId: "resort-a",
          paymentId: "00000000-0000-4000-8000-000000000001",
          OR: expect.arrayContaining([{ id: "00000000-0000-4000-8000-000000000002" }]),
        }),
      }),
    );
    expect(tx.refund.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "succeeded",
          providerReference: "rfnd-1",
        }),
      }),
    );
  });

  it("converts minor-unit refund notifications and stores them when no local refund exists", async () => {
    const body = {
      id: "event-refund-without-local-record",
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd-2",
            amount: 2500,
            currency: "INR",
            status: "processed",
            payment_id: "pay-1",
          },
        },
      },
    };

    await sendWebhook(body);

    expect(tx.refund.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: new Prisma.Decimal("25"),
          currency: "INR",
          status: "succeeded",
        }),
      }),
    );
  });

  it("does not let an out-of-order failed event downgrade a settled payment", async () => {
    tx.payment.findFirst.mockResolvedValue({ ...payment, status: "succeeded" });
    const body = {
      id: "event-late-failure",
      event: "payment.failed",
      payload: {
        payment_link: {
          entity: { id: "plink-1", reference_id: payment.id, status: "failed" },
        },
      },
    };

    await sendWebhook(body);

    expect(tx.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "succeeded" }),
      }),
    );
  });
});
