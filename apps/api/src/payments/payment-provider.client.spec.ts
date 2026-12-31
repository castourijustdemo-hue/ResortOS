import { createHmac } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { PaymentProviderClient } from "./payment-provider.client";

describe("PaymentProviderClient", () => {
  const client = new PaymentProviderClient();

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ["razorpay", "hex"],
    ["cashfree", "base64"],
    ["stripe", "stripe"],
  ] as const)("validates the %s raw-body signature", async (provider, format) => {
    const rawBody = Buffer.from('{"id":"evt_payment_1"}');
    const secret = "webhook-secret";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signedContent =
      provider === "cashfree"
        ? `${timestamp}${rawBody.toString("utf8")}`
        : provider === "stripe"
          ? `${timestamp}.${rawBody.toString("utf8")}`
          : rawBody;
    const digest = createHmac("sha256", secret).update(signedContent).digest();
    const signature =
      format === "hex"
        ? digest.toString("hex")
        : format === "base64"
          ? digest.toString("base64")
          : `t=${timestamp},v1=${digest.toString("hex")}`;

    await expect(
      client.parseWebhook(
        provider,
        rawBody,
        signature,
        provider === "cashfree" ? timestamp : undefined,
        secret,
      ),
    ).resolves.toEqual({ id: "evt_payment_1" });
  });

  it("rejects a signature that does not match the exact raw body", async () => {
    await expect(
      client.parseWebhook(
        "razorpay",
        Buffer.from('{"id":"evt_1"}'),
        "00".repeat(32),
        undefined,
        "webhook-secret",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects stale Stripe webhook signatures", async () => {
    const rawBody = Buffer.from('{"id":"evt_1"}');
    const timestamp = String(Math.floor(Date.now() / 1000) - 600);
    const signature = createHmac("sha256", "webhook-secret")
      .update(`${timestamp}.${rawBody.toString("utf8")}`)
      .digest("hex");

    await expect(
      client.parseWebhook(
        "stripe",
        rawBody,
        `t=${timestamp},v1=${signature}`,
        undefined,
        "webhook-secret",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("creates an idempotent Stripe hosted checkout with the server-calculated amount", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.test/session" }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );

    const result = await client.createCheckout(
      "stripe",
      "sandbox",
      { secretKey: "sk_test_placeholder" },
      {
        id: "payment-1",
        bookingReference: "RSV-1",
        amount: 125.5,
        currency: "USD",
        customerName: "Guest Example",
        customerEmail: "guest@example.test",
        returnUrl: "https://resort.example.test/booking/payment-return",
        option: "full",
      },
    );

    expect(result).toEqual({
      providerReference: "cs_test_1",
      checkoutUrl: "https://checkout.stripe.test/session",
    });
    const [url, options] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(new Headers(options.headers).get("idempotency-key")).toBe("payment-1");
    expect(String(options.body)).toContain("unit_amount%5D=12550");
  });

  it("requires a guest phone number for Cashfree hosted links", async () => {
    await expect(
      client.createCheckout(
        "cashfree",
        "sandbox",
        { clientId: "client", clientSecret: "secret" },
        {
          id: "payment-1",
          bookingReference: "RSV-1",
          amount: 10,
          currency: "INR",
          customerName: "Guest Example",
          customerEmail: "guest@example.test",
          returnUrl: "https://resort.example.test/booking/payment-return",
          option: "full",
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
