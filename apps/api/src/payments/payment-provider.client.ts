import { BadGatewayException, BadRequestException, Injectable } from "@nestjs/common";

export type PaymentProvider = "razorpay" | "cashfree" | "stripe";
export type GatewayCredentials = Record<string, string>;

export type GatewayCheckoutRequest = {
  id: string;
  bookingReference: string;
  amount: number;
  currency: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  returnUrl: string;
  option: string;
};

export type GatewayResult = {
  providerReference: string;
  checkoutUrl: string;
  gatewayPaymentId?: string;
  gatewayOrderId?: string;
};

export type GatewayPaymentStatus = {
  status: "pending" | "succeeded" | "failed" | "cancelled";
  gatewayPaymentId?: string;
  gatewayOrderId?: string;
};

export type GatewayRefundResult = {
  providerReference: string;
  status: "pending" | "succeeded" | "failed";
};

function minorUnits(amount: number, currency: string): number {
  let fractionDigits: number;
  try {
    fractionDigits =
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new BadRequestException("Unsupported payment currency");
  }
  const factor = 10 ** fractionDigits;
  const value = Math.round(amount * factor);
  if (!Number.isSafeInteger(value) || Math.abs(value / factor - amount) > 0.000001) {
    throw new BadRequestException("Payment amount is not valid for the selected currency");
  }
  return value;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

@Injectable()
export class PaymentProviderClient {
  async createCheckout(
    provider: PaymentProvider,
    environment: string,
    credentials: GatewayCredentials,
    request: GatewayCheckoutRequest,
  ): Promise<GatewayResult> {
    if (provider === "stripe") {
      const body = new URLSearchParams({
        mode: "payment",
        success_url: request.returnUrl,
        cancel_url: request.returnUrl,
        client_reference_id: request.id,
        customer_email: request.customerEmail,
        "line_items[0][price_data][currency]": request.currency.toLowerCase(),
        "line_items[0][price_data][unit_amount]": String(
          minorUnits(request.amount, request.currency),
        ),
        "line_items[0][price_data][product_data][name]": `Resort stay ${request.bookingReference} (${request.option})`,
        "line_items[0][quantity]": "1",
        "metadata[payment_id]": request.id,
        "payment_intent_data[metadata][payment_id]": request.id,
      });
      const response = await this.request(
        "https://api.stripe.com/v1/checkout/sessions",
        {
          method: "POST",
          headers: {
            authorization: this.basic(credentials.secretKey),
            "content-type": "application/x-www-form-urlencoded",
            "idempotency-key": request.id,
          },
          body,
        },
        "Stripe checkout",
      );
      const sessionId = text(response.id);
      const checkoutUrl = text(response.url);
      if (!sessionId || !checkoutUrl) {
        throw new BadGatewayException("Stripe did not return a hosted checkout session");
      }
      return {
        providerReference: sessionId,
        checkoutUrl,
        gatewayPaymentId: text(response.payment_intent),
      };
    }

    if (provider === "razorpay") {
      const response = await this.request(
        "https://api.razorpay.com/v1/payment_links",
        {
          method: "POST",
          headers: {
            authorization: this.basic(credentials.keyId, credentials.keySecret),
            "content-type": "application/json",
          },
          body: JSON.stringify({
            amount: minorUnits(request.amount, request.currency),
            currency: request.currency,
            accept_partial: false,
            reference_id: request.id,
            description: `Resort stay ${request.bookingReference} (${request.option})`,
            customer: {
              name: request.customerName,
              email: request.customerEmail,
              ...(request.customerPhone ? { contact: request.customerPhone } : {}),
            },
            notify: { sms: false, email: false },
            reminder_enable: false,
            callback_url: request.returnUrl,
            callback_method: "get",
            notes: { payment_id: request.id },
          }),
        },
        "Razorpay payment link",
      );
      const reference = text(response.id);
      const checkoutUrl = text(response.short_url);
      if (!reference || !checkoutUrl) {
        throw new BadGatewayException("Razorpay did not return a hosted payment link");
      }
      return { providerReference: reference, checkoutUrl };
    }

    const phone = request.customerPhone?.replace(/[^\d+]/g, "");
    if (!phone || !/^\+?\d{6,15}$/.test(phone)) {
      throw new BadRequestException("A valid phone number is required for Cashfree checkout");
    }
    const baseUrl =
      environment === "production"
        ? "https://api.cashfree.com/pg"
        : "https://sandbox.cashfree.com/pg";
    const response = await this.request(
      `${baseUrl}/links`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-client-id": credentials.clientId,
          "x-client-secret": credentials.clientSecret,
          "x-api-version": "2026-01-01",
          "x-idempotency-key": request.id,
        },
        body: JSON.stringify({
          link_id: request.id,
          link_amount: request.amount,
          link_currency: request.currency,
          link_purpose: `Resort stay ${request.bookingReference} (${request.option})`.slice(0, 500),
          link_partial_payments: false,
          link_notify: { send_email: false, send_sms: false },
          link_meta: { return_url: request.returnUrl },
          customer_details: {
            customer_name: request.customerName,
            customer_email: request.customerEmail,
            customer_phone: phone,
          },
          link_notes: { payment_id: request.id },
        }),
      },
      "Cashfree payment link",
    );
    const reference = text(response.link_id);
    const checkoutUrl = text(response.link_url);
    if (!reference || !checkoutUrl) {
      throw new BadGatewayException("Cashfree did not return a hosted payment link");
    }
    return { providerReference: reference, checkoutUrl };
  }

  async createRefund(
    provider: PaymentProvider,
    environment: string,
    credentials: GatewayCredentials,
    request: {
      id: string;
      amount: number;
      currency: string;
      reason?: string;
      gatewayPaymentId?: string | null;
      gatewayOrderId?: string | null;
    },
  ): Promise<GatewayRefundResult> {
    let response: Record<string, unknown>;
    if (provider === "stripe") {
      if (!request.gatewayPaymentId) {
        throw new BadRequestException("Stripe payment has no settled PaymentIntent to refund");
      }
      response = await this.request(
        "https://api.stripe.com/v1/refunds",
        {
          method: "POST",
          headers: {
            authorization: this.basic(credentials.secretKey),
            "content-type": "application/x-www-form-urlencoded",
            "idempotency-key": request.id,
          },
          body: new URLSearchParams({
            payment_intent: request.gatewayPaymentId,
            amount: String(minorUnits(request.amount, request.currency)),
            "metadata[refund_id]": request.id,
            ...(request.reason ? { "metadata[reason]": request.reason.slice(0, 500) } : {}),
          }),
        },
        "Stripe refund",
      );
    } else if (provider === "razorpay") {
      if (!request.gatewayPaymentId) {
        throw new BadRequestException("Razorpay payment has no settled payment ID to refund");
      }
      response = await this.request(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(request.gatewayPaymentId)}/refund`,
        {
          method: "POST",
          headers: {
            authorization: this.basic(credentials.keyId, credentials.keySecret),
            "content-type": "application/json",
          },
          body: JSON.stringify({
            amount: minorUnits(request.amount, request.currency),
            notes: { refund_id: request.id, reason: request.reason?.slice(0, 500) ?? "" },
          }),
        },
        "Razorpay refund",
      );
    } else {
      if (!request.gatewayOrderId) {
        throw new BadRequestException("Cashfree payment has no successful order ID to refund");
      }
      const baseUrl =
        environment === "production"
          ? "https://api.cashfree.com/pg"
          : "https://sandbox.cashfree.com/pg";
      response = await this.request(
        `${baseUrl}/orders/${encodeURIComponent(request.gatewayOrderId)}/refunds`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-client-id": credentials.clientId,
            "x-client-secret": credentials.clientSecret,
            "x-api-version": "2026-01-01",
            "x-idempotency-key": request.id,
          },
          body: JSON.stringify({
            refund_amount: request.amount,
            refund_id: request.id,
            refund_note: request.reason?.slice(0, 500) ?? "Resort refund",
          }),
        },
        "Cashfree refund",
      );
    }

    const reference = text(response.id) ?? text(response.cf_refund_id);
    const statusValue = (text(response.status) ?? text(response.refund_status) ?? "").toLowerCase();
    if (!reference) throw new BadGatewayException("Payment provider did not return a refund ID");
    return {
      providerReference: reference,
      status: ["succeeded", "processed", "success", "completed"].includes(statusValue)
        ? "succeeded"
        : ["failed", "error", "rejected"].includes(statusValue)
          ? "failed"
          : "pending",
    };
  }

  async fetchPaymentStatus(
    provider: PaymentProvider,
    environment: string,
    credentials: GatewayCredentials,
    providerReference: string,
  ): Promise<GatewayPaymentStatus> {
    let response: Record<string, unknown>;
    if (provider === "stripe") {
      response = await this.request(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(providerReference)}`,
        { headers: { authorization: this.basic(credentials.secretKey) } },
        "Stripe payment status",
      );
      const paymentStatus = text(response.payment_status);
      const sessionStatus = text(response.status);
      return {
        status:
          paymentStatus === "paid"
            ? "succeeded"
            : sessionStatus === "expired"
              ? "cancelled"
              : "pending",
        gatewayPaymentId: text(response.payment_intent),
      };
    }
    if (provider === "razorpay") {
      response = await this.request(
        `https://api.razorpay.com/v1/payment_links/${encodeURIComponent(providerReference)}`,
        {
          headers: {
            authorization: this.basic(credentials.keyId, credentials.keySecret),
          },
        },
        "Razorpay payment status",
      );
      const status = text(response.status)?.toLowerCase();
      const payments = Array.isArray(response.payments) ? response.payments : [];
      const settledPayment = payments
        .map(asObject)
        .find((payment) => ["captured", "authorized"].includes(String(payment.status)));
      return {
        status:
          status === "paid"
            ? "succeeded"
            : ["cancelled", "expired"].includes(status ?? "")
              ? "cancelled"
              : "pending",
        gatewayPaymentId: text(asObject(settledPayment).id),
      };
    }
    const baseUrl =
      environment === "production"
        ? "https://api.cashfree.com/pg"
        : "https://sandbox.cashfree.com/pg";
    response = await this.request(
      `${baseUrl}/links/${encodeURIComponent(providerReference)}`,
      {
        headers: {
          "x-client-id": credentials.clientId,
          "x-client-secret": credentials.clientSecret,
          "x-api-version": "2026-01-01",
        },
      },
      "Cashfree payment status",
    );
    const status = text(response.link_status)?.toUpperCase();
    return {
      status:
        status === "PAID"
          ? "succeeded"
          : ["CANCELLED", "EXPIRED"].includes(status ?? "")
            ? "cancelled"
            : "pending",
    };
  }

  async parseWebhook(
    provider: PaymentProvider,
    rawBody: Buffer,
    signature: string | undefined,
    timestamp: string | undefined,
    secret: string,
  ): Promise<Record<string, unknown>> {
    const { createHmac, timingSafeEqual } = await import("node:crypto");
    if (!signature) throw new BadRequestException("Webhook signature is missing");
    const raw = rawBody.toString("utf8");
    let expected: Buffer;
    let actual: Buffer;
    if (provider === "cashfree") {
      if (!timestamp) throw new BadRequestException("Cashfree webhook timestamp is missing");
      expected = createHmac("sha256", secret).update(`${timestamp}${raw}`).digest();
      actual = Buffer.from(signature, "base64");
    } else if (provider === "razorpay") {
      expected = createHmac("sha256", secret).update(rawBody).digest();
      actual = Buffer.from(signature, "hex");
    } else {
      const pieces = Object.fromEntries(
        signature
          .split(",")
          .map((part) => part.split("=", 2))
          .filter(([key, value]) => key && value),
      );
      const sentAt = Number(pieces.t);
      const signatureAge = Math.abs(Date.now() / 1000 - sentAt);
      if (!Number.isFinite(sentAt) || signatureAge > 300 || !pieces.v1) {
        throw new BadRequestException("Stripe webhook signature is invalid or expired");
      }
      expected = createHmac("sha256", secret).update(`${pieces.t}.${raw}`).digest();
      actual = Buffer.from(pieces.v1, "hex");
    }
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new BadRequestException("Webhook signature verification failed");
    }
    try {
      return asObject(JSON.parse(raw));
    } catch {
      throw new BadRequestException("Webhook body is not valid JSON");
    }
  }

  private basic(username: string, password = ""): string {
    return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  }

  private async request(
    url: string,
    init: RequestInit,
    operation: string,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new BadGatewayException(`${operation} could not reach the payment provider`);
    }
    if (!response.ok) {
      throw new BadGatewayException(`${operation} was rejected by the payment provider`);
    }
    try {
      return asObject(await response.json());
    } catch {
      throw new BadGatewayException(`${operation} returned an invalid response`);
    }
  }
}
