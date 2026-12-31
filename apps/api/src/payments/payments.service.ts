import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import {
  GatewayCredentials,
  PaymentProvider,
  PaymentProviderClient,
} from "./payment-provider.client";

const PROVIDERS: PaymentProvider[] = ["razorpay", "cashfree", "stripe"];
const SETTLED = ["succeeded", "paid", "captured", "completed"];
const OPEN_PAYMENT_STATUSES = ["pending", "processing", "creating"];

type Db = PrismaService | Prisma.TransactionClient;
type CheckoutOption = "full" | "advance" | "balance";
type NormalizedWebhook = {
  eventId: string;
  eventType: string;
  currency?: string;
  reference?: string;
  paymentId?: string;
  gatewayPaymentId?: string;
  gatewayOrderId?: string;
  status?: "pending" | "succeeded" | "failed" | "cancelled";
  refundId?: string;
  refundReference?: string;
  refundAmount?: number;
  refundAmountMinor?: boolean;
};

function text(value: unknown, label: string, maxLength = 180): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new BadRequestException(`${label} is required`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maxLength = 500): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return value.trim() || undefined;
}

function decimal(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
}

function positiveMoney(value: unknown, label: string): Prisma.Decimal {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new BadRequestException(`${label} must be a positive amount`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 9_999_999_999) {
    throw new BadRequestException(`${label} must be a positive amount`);
  }
  const amount = decimal(String(value));
  if (!amount.isFinite() || amount.decimalPlaces() > 2) {
    throw new BadRequestException(`${label} must have no more than two decimal places`);
  }
  return amount;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function idempotency(value: unknown): string {
  const key = text(value, "Idempotency-Key", 120);
  if (!/^[\w.:/-]+$/.test(key)) throw new BadRequestException("Idempotency-Key is invalid");
  return key;
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function isProvider(value: unknown): value is PaymentProvider {
  return typeof value === "string" && PROVIDERS.includes(value as PaymentProvider);
}

function isSettled(status: string): boolean {
  return SETTLED.includes(status);
}

function safeEmail(value: unknown): string {
  const email = text(value, "Guest email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException("Guest email is invalid");
  }
  return email;
}

function normalizedStatus(value: unknown): NormalizedWebhook["status"] {
  const status = typeof value === "string" ? value.toLowerCase() : "";
  if (
    ["paid", "success", "succeeded", "captured", "processed", "completed"].includes(status) ||
    /(^|[_. ])(success|succeeded|paid|captured|completed)([_. ]|$)/.test(status)
  ) {
    return "succeeded";
  }
  if (
    ["failed", "error", "rejected"].includes(status) ||
    /(^|[_. ])(failed|failure|error|rejected)([_. ]|$)/.test(status)
  )
    return "failed";
  if (
    ["cancelled", "canceled", "expired"].includes(status) ||
    /(^|[_. ])(cancelled|canceled|expired)([_. ]|$)/.test(status)
  )
    return "cancelled";
  if (["pending", "created", "issued", "active", "partially_paid"].includes(status)) {
    return "pending";
  }
  return undefined;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: SecretEncryptionService,
    private readonly gateway: PaymentProviderClient,
  ) {}

  async resolveResort(slugValue: unknown, domainValue: unknown, host?: string) {
    const slug = optionalText(slugValue, "Resort", 100);
    const domain = optionalText(domainValue ?? host, "Resort domain", 255)?.toLowerCase();
    if (!slug && !domain) throw new BadRequestException("Resort is required");
    const resort = await this.prisma.resort.findFirst({
      where: {
        status: "active",
        deletedAt: null,
        ...(slug
          ? { slug }
          : { domains: { some: { domain, status: "verified", deletedAt: null } } }),
      },
    });
    if (!resort) throw new NotFoundException("Resort was not found");
    return resort;
  }

  async publicProviders(resortId: string) {
    const configs = await this.prisma.paymentGatewayConfig.findMany({
      where: { resortId, enabled: true, deletedAt: null, webhookSecretEncrypted: { not: null } },
      select: { provider: true, environment: true, advanceAmount: true },
      orderBy: { provider: "asc" },
    });
    return configs.map((config) => ({
      provider: config.provider,
      environment: config.environment,
      supportsAdvance: Boolean(config.advanceAmount && config.advanceAmount.greaterThan(0)),
      requiresPhone: config.provider === "cashfree",
    }));
  }

  async gatewayConfigs(resortId: string) {
    const configs = await this.prisma.paymentGatewayConfig.findMany({
      where: { resortId, deletedAt: null },
      orderBy: { provider: "asc" },
    });
    return configs.map((config) => ({
      id: config.id,
      provider: config.provider,
      environment: config.environment,
      enabled: config.enabled,
      hasCredentials: Boolean(config.credentialsEncrypted),
      hasWebhookSecret: Boolean(config.webhookSecretEncrypted),
      advanceAmount: config.advanceAmount ? Number(config.advanceAmount) : null,
      webhookPath: `/api/v1/payments/webhooks/${config.id}`,
      updatedAt: config.updatedAt,
    }));
  }

  async saveGatewayConfig(
    resortId: string,
    actorId: string,
    providerValue: unknown,
    body: Record<string, unknown>,
  ) {
    if (!isProvider(providerValue)) throw new BadRequestException("Unsupported payment provider");
    const provider = providerValue;
    const environment = text(body.environment ?? "sandbox", "Environment", 20);
    if (!["sandbox", "production"].includes(environment)) {
      throw new BadRequestException("Environment must be sandbox or production");
    }
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
      throw new BadRequestException("Enabled must be true or false");
    }
    const existing = await this.prisma.paymentGatewayConfig.findUnique({
      where: { resortId_provider: { resortId, provider } },
    });
    const enabled = body.enabled === undefined ? (existing?.enabled ?? false) : body.enabled;
    const credentials = this.credentials(provider, body.credentials, existing);
    const secretValue = optionalText(body.webhookSecret, "Webhook secret", 1000);
    const webhookSecretEncrypted = secretValue
      ? this.encryption.encryptPaymentSecret(secretValue)
      : existing?.webhookSecretEncrypted;
    if (enabled && !webhookSecretEncrypted) {
      throw new BadRequestException(
        "Set the provider webhook signing secret before enabling payments",
      );
    }
    const advanceAmount =
      body.advanceAmount === undefined || body.advanceAmount === null || body.advanceAmount === ""
        ? null
        : positiveMoney(body.advanceAmount, "Advance amount");
    const credentialsEncrypted = this.encryption.encryptPaymentSecret(JSON.stringify(credentials));
    const config = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.paymentGatewayConfig.upsert({
        where: { resortId_provider: { resortId, provider } },
        create: {
          resortId,
          provider,
          environment,
          enabled,
          credentialsEncrypted,
          webhookSecretEncrypted: webhookSecretEncrypted ?? null,
          advanceAmount,
        },
        update: {
          environment,
          enabled,
          credentialsEncrypted,
          webhookSecretEncrypted: webhookSecretEncrypted ?? null,
          advanceAmount,
          deletedAt: null,
        },
      });
      await this.audit(
        resortId,
        actorId,
        "payment_gateway.configured",
        "payment_gateway_config",
        saved.id,
        {
          provider,
          environment,
          enabled,
          advanceAmount: advanceAmount?.toString() ?? null,
        },
        tx,
      );
      return saved;
    });
    return {
      id: config.id,
      provider: config.provider,
      environment: config.environment,
      enabled: config.enabled,
      hasCredentials: true,
      hasWebhookSecret: Boolean(config.webhookSecretEncrypted),
      advanceAmount: config.advanceAmount ? Number(config.advanceAmount) : null,
      webhookPath: `/api/v1/payments/webhooks/${config.id}`,
      updatedAt: config.updatedAt,
    };
  }

  async disableGateway(resortId: string, actorId: string, configId: string) {
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.paymentGatewayConfig.updateMany({
        where: { id: configId, resortId, deletedAt: null },
        data: { enabled: false },
      });
      if (!result.count) throw new NotFoundException("Payment gateway configuration not found");
      await this.audit(
        resortId,
        actorId,
        "payment_gateway.disabled",
        "payment_gateway_config",
        configId,
        undefined,
        tx,
      );
    });
    return { enabled: false };
  }

  async checkout(
    body: Record<string, unknown>,
    keyValue: unknown,
    host: string | undefined,
    origin: string | undefined,
  ) {
    const resort = await this.resolveResort(body.resort ?? body.resortSlug, body.domain, host);
    const bookingId = text(body.bookingId, "Booking", 80);
    const guestEmail = safeEmail(body.email);
    const provider = body.provider;
    if (!isProvider(provider)) throw new BadRequestException("Unsupported payment provider");
    const option = text(body.option ?? "full", "Payment option", 20) as CheckoutOption;
    if (!["full", "advance", "balance"].includes(option)) {
      throw new BadRequestException("Payment option must be full, advance or balance");
    }
    const key = idempotency(keyValue);
    const phone = optionalText(body.phone, "Guest phone", 40);
    const hash = requestHash({ bookingId, guestEmail, phone, provider, option });
    const returnUrl = await this.paymentReturnUrl(resort.id, origin);

    let payment = await this.existingCheckout(resort.id, key, hash);
    if (!payment) {
      try {
        payment = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT "id" FROM "bookings"
            WHERE "id" = ${bookingId}::uuid AND "resort_id" = ${resort.id}::uuid
            FOR UPDATE
          `;
          const booking = await tx.booking.findFirst({
            where: { id: bookingId, resortId: resort.id, deletedAt: null },
            include: {
              guest: { select: { firstName: true, lastName: true, email: true, phone: true } },
              payments: { include: { refunds: true } },
            },
          });
          if (!booking || booking.guest.email?.toLowerCase() !== guestEmail) {
            throw new NotFoundException("Reservation was not found for that email");
          }
          if (["cancelled", "no_show"].includes(booking.status)) {
            throw new ConflictException("Cancelled reservations cannot be paid");
          }
          const config = await tx.paymentGatewayConfig.findFirst({
            where: {
              resortId: resort.id,
              provider,
              enabled: true,
              deletedAt: null,
              webhookSecretEncrypted: { not: null },
            },
          });
          if (!config)
            throw new NotFoundException("Payment provider is not configured for this resort");
          const existingByKey = await tx.payment.findUnique({
            where: { resortId_idempotencyKey: { resortId: resort.id, idempotencyKey: key } },
          });
          if (existingByKey) {
            if (existingByKey.requestHash !== hash) {
              throw new ConflictException(
                "Idempotency-Key was already used for a different payment",
              );
            }
            return existingByKey;
          }
          const activePayment = booking.payments.find((item) =>
            OPEN_PAYMENT_STATUSES.includes(item.status),
          );
          if (activePayment) {
            throw new ConflictException("A payment link is already open for this reservation");
          }
          const collected = this.netCollected(booking.payments);
          const due = decimal(booking.total).sub(collected);
          if (!due.greaterThan(0))
            throw new ConflictException("Reservation has no outstanding balance");
          const amount =
            option === "advance"
              ? config.advanceAmount
                ? decimal(config.advanceAmount).lessThan(due)
                  ? decimal(config.advanceAmount)
                  : due
                : null
              : due;
          if (!amount?.greaterThan(0)) {
            throw new BadRequestException(
              "Configure an advance amount before offering advance payment",
            );
          }
          return tx.payment.create({
            data: {
              resortId: resort.id,
              bookingId: booking.id,
              gatewayConfigId: config.id,
              provider,
              providerReference: `local:${randomUUID()}`,
              idempotencyKey: key,
              requestHash: hash,
              paymentOption: option,
              status: "processing",
              currency: booking.currency,
              amount,
            },
          });
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          payment = await this.existingCheckout(resort.id, key, hash);
        }
        if (!payment) throw error;
      }
    }
    if (payment.requestHash !== hash) {
      throw new ConflictException("Idempotency-Key was already used for a different payment");
    }
    if (payment.checkoutUrl) return this.checkoutResult(payment);
    if (payment.status === "creating") {
      return this.checkoutResult(payment);
    }
    if (payment.status !== "processing") {
      throw new ConflictException(
        "The previous payment attempt failed; start a new payment request",
      );
    }
    const config = await this.prisma.paymentGatewayConfig.findFirst({
      where: { id: payment.gatewayConfigId ?? undefined, resortId: resort.id, deletedAt: null },
    });
    if (!config) throw new NotFoundException("Payment provider configuration not found");
    const booking = await this.prisma.booking.findFirst({
      where: { id: payment.bookingId, resortId: resort.id },
      include: { guest: { select: { firstName: true, lastName: true, email: true, phone: true } } },
    });
    if (!booking) throw new NotFoundException("Reservation not found");
    const credentials = this.decryptCredentials(config);
    const claimed = await this.prisma.payment.updateMany({
      where: { id: payment.id, status: "processing", checkoutUrl: null },
      data: { status: "creating" },
    });
    if (!claimed.count) {
      const current = await this.prisma.payment.findFirst({ where: { id: payment.id } });
      if (current?.checkoutUrl) return this.checkoutResult(current);
      if (current?.status === "creating") return this.checkoutResult(current);
      if (!current) throw new NotFoundException("Payment request was not found");
      throw new ConflictException("The payment request is no longer available for checkout");
    }
    let result: Awaited<ReturnType<PaymentProviderClient["createCheckout"]>>;
    try {
      result = await this.gateway.createCheckout(provider, config.environment, credentials, {
        id: payment.id,
        bookingReference: booking.reference,
        amount: Number(payment.amount),
        currency: payment.currency,
        customerName: `${booking.guest.firstName} ${booking.guest.lastName}`,
        customerEmail: guestEmail,
        customerPhone: phone ?? booking.guest.phone ?? undefined,
        returnUrl: `${returnUrl}?payment=${encodeURIComponent(payment.id)}`,
        option,
      });
    } catch (error) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: "failed", failureReason: "Payment link creation failed" },
      });
      await this.audit(resort.id, null, "payment.checkout_failed", "payment", payment.id, {
        provider,
      });
      throw error;
    }
    payment = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        providerReference: result.providerReference,
        checkoutUrl: result.checkoutUrl,
        gatewayPaymentId: result.gatewayPaymentId,
        gatewayOrderId: result.gatewayOrderId,
        status: "pending",
      },
    });
    await this.audit(resort.id, null, "payment.checkout_created", "payment", payment.id, {
      provider,
      amount: payment.amount.toString(),
      currency: payment.currency,
    });
    return this.checkoutResult(payment);
  }

  async paymentStatus(paymentId: string, body: Record<string, unknown>, host?: string) {
    const resort = await this.resolveResort(body.resort ?? body.resortSlug, body.domain, host);
    const email = safeEmail(body.email);
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        resortId: resort.id,
        booking: { guest: { email } },
      },
      select: {
        id: true,
        status: true,
        amount: true,
        currency: true,
        booking: {
          select: {
            id: true,
            reference: true,
            status: true,
            paymentStatus: true,
            total: true,
            currency: true,
            payments: {
              select: {
                amount: true,
                status: true,
                refunds: { select: { amount: true, status: true } },
              },
            },
          },
        },
      },
    });
    if (!payment) throw new NotFoundException("Payment was not found for that reservation");
    const amountDue = Math.max(
      0,
      Number(payment.booking.total) - Number(this.netCollected(payment.booking.payments)),
    );
    return {
      id: payment.id,
      status: payment.status,
      amount: Number(payment.amount),
      currency: payment.currency,
      booking: {
        id: payment.booking.id,
        reference: payment.booking.reference,
        status: payment.booking.status,
        paymentStatus: payment.booking.paymentStatus,
        total: Number(payment.booking.total),
        currency: payment.booking.currency,
        amountDue,
      },
    };
  }

  async handleWebhook(
    configId: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
  ) {
    if (!rawBody?.length) throw new BadRequestException("Raw webhook body is required");
    const config = await this.prisma.paymentGatewayConfig.findFirst({
      where: { id: configId, deletedAt: null },
    });
    if (!config || !isProvider(config.provider)) {
      throw new NotFoundException("Webhook configuration not found");
    }
    if (!config.webhookSecretEncrypted) {
      throw new BadRequestException("Webhook signing secret is not configured");
    }
    const firstHeader = (name: string) => {
      const value = headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    const secret = this.encryption.decryptPaymentSecret(config.webhookSecretEncrypted);
    const body = await this.gateway.parseWebhook(
      config.provider,
      rawBody,
      firstHeader(
        config.provider === "stripe"
          ? "stripe-signature"
          : config.provider === "razorpay"
            ? "x-razorpay-signature"
            : "x-webhook-signature",
      ),
      firstHeader("x-webhook-timestamp"),
      secret,
    );
    const event = this.normalizeWebhook(
      config.provider,
      body,
      config.provider === "razorpay"
        ? firstHeader("x-razorpay-event-id")
        : config.provider === "cashfree"
          ? firstHeader("x-idempotency-header")
          : undefined,
      rawBody,
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        const eventRow = await tx.paymentWebhookEvent.create({
          data: {
            resortId: config.resortId,
            gatewayConfigId: config.id,
            provider: config.provider,
            eventId: event.eventId,
            eventType: event.eventType.slice(0, 120),
            status: "received",
            gatewayReference: event.reference ?? event.refundReference ?? null,
          },
        });
        const payment = await this.findWebhookPayment(tx, config, event);
        if (!payment) {
          await tx.paymentWebhookEvent.update({
            where: { id: eventRow.id },
            data: { status: "unmatched", processedAt: new Date() },
          });
          return { received: true, matched: false };
        }
        if (event.refundReference) {
          const matchedRefund = await this.applyRefundWebhook(tx, payment, event);
          if (!matchedRefund) {
            await tx.paymentWebhookEvent.update({
              where: { id: eventRow.id },
              data: { status: "unmatched", paymentId: payment.id, processedAt: new Date() },
            });
            return { received: true, matched: false };
          }
        } else if (event.status) {
          const nextStatus =
            isSettled(payment.status) && event.status !== "succeeded"
              ? payment.status
              : event.status;
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: nextStatus,
              ...(event.gatewayPaymentId ? { gatewayPaymentId: event.gatewayPaymentId } : {}),
              ...(event.gatewayOrderId ? { gatewayOrderId: event.gatewayOrderId } : {}),
              ...(nextStatus === "succeeded" ? { paidAt: payment.paidAt ?? new Date() } : {}),
              ...(nextStatus === "failed" ? { failureReason: "Payment failed at provider" } : {}),
            },
          });
          await this.refreshBookingPaymentStatus(tx, config.resortId, payment.bookingId);
          await tx.auditLog.create({
            data: {
              resortId: config.resortId,
              action: `payment.${nextStatus}`,
              entityType: "payment",
              entityId: payment.id,
              afterData: {
                provider: config.provider,
                status: nextStatus,
                gatewayReference: event.reference ?? null,
              },
            },
          });
        }
        await tx.paymentWebhookEvent.update({
          where: { id: eventRow.id },
          data: {
            status: event.status || event.refundReference ? "processed" : "ignored",
            paymentId: payment.id,
            processedAt: new Date(),
          },
        });
        return { received: true, matched: true };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { received: true, duplicate: true };
      }
      throw error;
    }
  }

  async listPayments(resortId: string) {
    return this.prisma.payment.findMany({
      where: { resortId, archivedAt: null },
      include: {
        booking: { include: { guest: { select: { firstName: true, lastName: true } } } },
        refunds: { select: { amount: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async listRefunds(resortId: string) {
    return this.prisma.refund.findMany({
      where: { resortId },
      include: {
        payment: { select: { provider: true, status: true, providerReference: true } },
        booking: {
          select: { reference: true, guest: { select: { firstName: true, lastName: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async paymentBookings(resortId: string) {
    return this.prisma.booking.findMany({
      where: {
        resortId,
        deletedAt: null,
        status: { notIn: ["cancelled", "no_show"] },
        paymentStatus: { notIn: ["paid", "refunded"] },
      },
      select: {
        id: true,
        reference: true,
        total: true,
        currency: true,
        guest: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async reconciliation(resortId: string, fromValue?: unknown, toValue?: unknown) {
    const from = fromValue
      ? this.parseDate(fromValue, "Start date")
      : new Date(Date.now() - 30 * 86_400_000);
    const to = toValue ? this.parseDate(toValue, "End date") : new Date();
    if (to <= from) throw new BadRequestException("End date must be after start date");
    const [payments, refunds, unmatchedEvents] = await Promise.all([
      this.prisma.payment.findMany({
        where: { resortId, createdAt: { gte: from, lte: to }, archivedAt: null },
        include: { refunds: { select: { amount: true, status: true } } },
      }),
      this.prisma.refund.findMany({
        where: {
          resortId,
          createdAt: { gte: from, lte: to },
          status: { in: ["succeeded", "completed"] },
        },
        select: { amount: true, currency: true },
      }),
      this.prisma.paymentWebhookEvent.count({
        where: { resortId, status: "unmatched", receivedAt: { gte: from, lte: to } },
      }),
    ]);
    const byProvider = new Map<
      string,
      { provider: string; currency: string; status: string; count: number; amount: number }
    >();
    for (const payment of payments) {
      const key = `${payment.provider}:${payment.currency}:${payment.status}`;
      const row = byProvider.get(key) ?? {
        provider: payment.provider,
        currency: payment.currency,
        status: payment.status,
        count: 0,
        amount: 0,
      };
      row.count += 1;
      row.amount += Number(payment.amount);
      byProvider.set(key, row);
    }
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      paymentCount: payments.length,
      settledAmount: payments
        .filter((payment) => isSettled(payment.status))
        .reduce((sum, payment) => sum + Number(payment.amount), 0),
      refundedAmount: refunds.reduce((sum, refund) => sum + Number(refund.amount), 0),
      unmatchedWebhookEvents: unmatchedEvents,
      providers: [...byProvider.values()],
    };
  }

  async reconcilePayment(resortId: string, actorId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, resortId },
    });
    if (!payment) throw new NotFoundException("Payment not found");
    if (!payment.gatewayConfigId || !payment.providerReference || payment.provider === "manual") {
      throw new BadRequestException("This payment cannot be reconciled with a gateway");
    }
    const config = await this.prisma.paymentGatewayConfig.findFirst({
      where: { id: payment.gatewayConfigId, resortId, deletedAt: null },
    });
    if (!config || !isProvider(config.provider))
      throw new NotFoundException("Gateway configuration not found");
    const status = await this.gateway.fetchPaymentStatus(
      config.provider,
      config.environment,
      this.decryptCredentials(config),
      payment.providerReference,
    );
    const updated = await this.prisma.$transaction(async (tx) => {
      const nextStatus =
        isSettled(payment.status) && status.status !== "succeeded" ? payment.status : status.status;
      const row = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: nextStatus,
          ...(status.gatewayPaymentId ? { gatewayPaymentId: status.gatewayPaymentId } : {}),
          ...(status.gatewayOrderId ? { gatewayOrderId: status.gatewayOrderId } : {}),
          ...(nextStatus === "succeeded" ? { paidAt: payment.paidAt ?? new Date() } : {}),
        },
      });
      await this.refreshBookingPaymentStatus(tx, resortId, payment.bookingId);
      await this.audit(
        resortId,
        actorId,
        "payment.reconciled",
        "payment",
        payment.id,
        {
          provider: config.provider,
          status: nextStatus,
        },
        tx,
      );
      return row;
    });
    return { id: updated.id, status: updated.status, provider: updated.provider };
  }

  async recordManualPayment(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
    keyValue: unknown,
  ) {
    const bookingId = text(body.bookingId, "Booking", 80);
    const amount = positiveMoney(body.amount, "Payment amount");
    const method = text(body.method, "Payment method", 30);
    if (!["cash", "bank_transfer", "card_terminal", "other"].includes(method)) {
      throw new BadRequestException("Unsupported manual payment method");
    }
    const reference = optionalText(body.reference, "Payment reference", 120);
    const key = idempotency(keyValue);
    const hash = requestHash({ bookingId, amount: amount.toString(), method, reference });
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "bookings"
          WHERE "id" = ${bookingId}::uuid AND "resort_id" = ${resortId}::uuid
          FOR UPDATE
        `;
        const existing = await tx.payment.findUnique({
          where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
        });
        if (existing) {
          if (existing.requestHash !== hash) {
            throw new ConflictException("Idempotency-Key was already used for a different payment");
          }
          return existing;
        }
        const booking = await tx.booking.findFirst({
          where: { id: bookingId, resortId, deletedAt: null },
          include: { payments: { include: { refunds: true } } },
        });
        if (!booking) throw new NotFoundException("Reservation not found");
        if (["cancelled", "no_show"].includes(booking.status)) {
          throw new ConflictException("Cancelled reservations cannot be paid");
        }
        if (booking.payments.some((payment) => OPEN_PAYMENT_STATUSES.includes(payment.status))) {
          throw new ConflictException("An online payment link is still open for this reservation");
        }
        const due = decimal(booking.total).sub(this.netCollected(booking.payments));
        if (!due.greaterThan(0) || amount.greaterThan(due)) {
          throw new ConflictException("Payment exceeds the outstanding reservation balance");
        }
        const payment = await tx.payment.create({
          data: {
            resortId,
            bookingId,
            provider: "manual",
            providerReference: reference ? `manual:${reference}` : `manual:${randomUUID()}`,
            idempotencyKey: key,
            requestHash: hash,
            paymentMethod: method,
            status: "succeeded",
            currency: booking.currency,
            amount,
            paidAt: new Date(),
          },
        });
        await this.refreshBookingPaymentStatus(tx, resortId, bookingId);
        await this.audit(
          resortId,
          actorId,
          "payment.manual_recorded",
          "payment",
          payment.id,
          {
            amount: amount.toString(),
            currency: booking.currency,
            method,
            reference: reference ?? null,
          },
          tx,
        );
        return payment;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existing = await this.prisma.payment.findUnique({
          where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
        });
        if (existing?.requestHash === hash) return existing;
      }
      throw error;
    }
  }

  async requestRefund(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
    keyValue: unknown,
  ) {
    const paymentId = text(body.paymentId, "Payment", 80);
    const amount = positiveMoney(body.amount, "Refund amount");
    const reason = optionalText(body.reason, "Reason", 500);
    const key = idempotency(keyValue);
    const hash = requestHash({ paymentId, amount: amount.toString(), reason });
    const existing = await this.prisma.refund.findUnique({
      where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
    });
    if (existing) {
      if (existing.requestHash !== hash) {
        throw new ConflictException("Idempotency-Key was already used for a different refund");
      }
      return existing;
    }
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, resortId, status: { in: SETTLED } },
    });
    if (!payment) throw new NotFoundException("Settled payment not found");
    if (payment.provider === "manual") {
      throw new BadRequestException("Manual payments require a separately recorded manual refund");
    }
    const config = await this.prisma.paymentGatewayConfig.findFirst({
      where: { id: payment.gatewayConfigId ?? undefined, resortId, deletedAt: null },
    });
    if (!config || !isProvider(config.provider) || config.provider !== payment.provider) {
      throw new NotFoundException("Payment gateway configuration not found");
    }
    const credentials = this.decryptCredentials(config);
    const record = await this.createRefundRecord(resortId, actorId, {
      paymentId,
      amount,
      reason,
      key,
      hash,
    });
    if (record.existing) return record.refund;
    let result: Awaited<ReturnType<PaymentProviderClient["createRefund"]>>;
    try {
      result = await this.gateway.createRefund(config.provider, config.environment, credentials, {
        id: record.refund.id,
        amount: Number(record.refund.amount),
        currency: record.refund.currency,
        reason: record.refund.reason ?? undefined,
        gatewayPaymentId: record.payment.gatewayPaymentId,
        gatewayOrderId: record.payment.gatewayOrderId,
      });
    } catch (error) {
      await this.prisma.refund.update({
        where: { id: record.refund.id },
        data: {
          failureReason:
            "Provider response was not confirmed; verify provider dashboard before retrying",
        },
      });
      throw error;
    }
    const updated = await this.prisma.refund.update({
      where: { id: record.refund.id },
      data: {
        providerReference: result.providerReference,
        status: result.status,
        ...(result.status === "succeeded" || result.status === "failed"
          ? { processedAt: new Date() }
          : {}),
      },
    });
    await this.refreshBookingPaymentStatus(this.prisma, resortId, record.refund.bookingId);
    await this.audit(resortId, actorId, `refund.${result.status}`, "refund", updated.id, {
      provider: config.provider,
      amount: updated.amount.toString(),
      status: result.status,
    });
    return updated;
  }

  async recordManualRefund(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
    keyValue: unknown,
  ) {
    const paymentId = text(body.paymentId, "Payment", 80);
    const amount = positiveMoney(body.amount, "Refund amount");
    const reason = optionalText(body.reason, "Reason", 500);
    const reference = optionalText(body.reference, "Refund reference", 120);
    const key = idempotency(keyValue);
    const hash = requestHash({ paymentId, amount: amount.toString(), reason, reference });
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "payments"
        WHERE "id" = ${paymentId}::uuid AND "resort_id" = ${resortId}::uuid
        FOR UPDATE
      `;
      const existing = await tx.refund.findUnique({
        where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
      });
      if (existing) {
        if (existing.requestHash !== hash) {
          throw new ConflictException("Idempotency-Key was already used for a different refund");
        }
        return existing;
      }
      const payment = await tx.payment.findFirst({
        where: { id: paymentId, resortId, provider: "manual", status: { in: SETTLED } },
      });
      if (!payment) throw new NotFoundException("Manual settled payment not found");
      const totals = await tx.refund.aggregate({
        where: {
          resortId,
          paymentId,
          status: { in: ["pending", "processing", "succeeded", "completed"] },
        },
        _sum: { amount: true },
      });
      if (amount.greaterThan(decimal(payment.amount).sub(totals._sum.amount ?? 0))) {
        throw new ConflictException("Refund exceeds the remaining refundable amount");
      }
      const refund = await tx.refund.create({
        data: {
          resortId,
          paymentId,
          bookingId: payment.bookingId,
          idempotencyKey: key,
          requestHash: hash,
          status: "succeeded",
          currency: payment.currency,
          amount,
          reason,
          providerReference: reference ? `manual:${reference}` : null,
          processedAt: new Date(),
        },
      });
      await this.refreshBookingPaymentStatus(tx, resortId, payment.bookingId);
      await this.audit(
        resortId,
        actorId,
        "refund.manual_recorded",
        "refund",
        refund.id,
        {
          amount: amount.toString(),
          reference: reference ?? null,
        },
        tx,
      );
      return refund;
    });
  }

  private async createRefundRecord(
    resortId: string,
    actorId: string,
    request: {
      paymentId: string;
      amount: Prisma.Decimal;
      reason?: string;
      key: string;
      hash: string;
    },
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "payments"
          WHERE "id" = ${request.paymentId}::uuid AND "resort_id" = ${resortId}::uuid
          FOR UPDATE
        `;
        const existing = await tx.refund.findUnique({
          where: { resortId_idempotencyKey: { resortId, idempotencyKey: request.key } },
        });
        if (existing) {
          if (existing.requestHash !== request.hash) {
            throw new ConflictException("Idempotency-Key was already used for a different refund");
          }
          const payment = await tx.payment.findFirst({
            where: { id: existing.paymentId, resortId },
          });
          if (!payment) throw new NotFoundException("Payment not found");
          return { refund: existing, payment, provider: payment.provider, existing: true };
        }
        const payment = await tx.payment.findFirst({
          where: { id: request.paymentId, resortId, status: { in: SETTLED } },
        });
        if (!payment) throw new NotFoundException("Settled payment not found");
        const totals = await tx.refund.aggregate({
          where: {
            resortId,
            paymentId: payment.id,
            status: { in: ["pending", "processing", "succeeded", "completed"] },
          },
          _sum: { amount: true },
        });
        if (request.amount.greaterThan(decimal(payment.amount).sub(totals._sum.amount ?? 0))) {
          throw new ConflictException("Refund exceeds the remaining refundable payment amount");
        }
        const refund = await tx.refund.create({
          data: {
            resortId,
            paymentId: payment.id,
            bookingId: payment.bookingId,
            idempotencyKey: request.key,
            requestHash: request.hash,
            status: "processing",
            currency: payment.currency,
            amount: request.amount,
            reason: request.reason,
          },
        });
        await this.audit(
          resortId,
          actorId,
          "refund.requested",
          "refund",
          refund.id,
          {
            paymentId: payment.id,
            amount: request.amount.toString(),
            status: "processing",
          },
          tx,
        );
        return { refund, payment, provider: payment.provider, existing: false };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private normalizeWebhook(
    provider: PaymentProvider,
    body: Record<string, unknown>,
    eventHeader: string | undefined,
    rawBody: Buffer,
  ): NormalizedWebhook {
    const data = object(body.data);
    const payload = object(body.payload);
    const eventType = String(body.type ?? body.event ?? body.event_type ?? "unknown");
    let external: Record<string, unknown>;
    let payment: Record<string, unknown>;
    let refund: Record<string, unknown>;
    let paymentId: string | undefined;
    let reference: string | undefined;
    let gatewayPaymentId: string | undefined;
    let gatewayOrderId: string | undefined;
    let status: NormalizedWebhook["status"];
    let refundId: string | undefined;
    let refundReference: string | undefined;
    let refundAmount: number | undefined;
    let refundAmountMinor = false;
    let currency: string | undefined;

    if (provider === "stripe") {
      external = object(data.object);
      const metadata = object(external.metadata);
      currency = textOrUndefined(external.currency)?.toUpperCase();
      paymentId =
        uuidOrUndefined(metadata.payment_id) ?? uuidOrUndefined(external.client_reference_id);
      reference = textOrUndefined(external.id);
      gatewayPaymentId =
        textOrUndefined(external.payment_intent) ??
        (typeof external.payment_intent === "object"
          ? textOrUndefined(object(external.payment_intent).id)
          : undefined);
      if (eventType.startsWith("refund.")) {
        refundId = uuidOrUndefined(object(external.metadata).refund_id);
        refundReference = textOrUndefined(external.id);
        refundAmount = numberOrUndefined(external.amount);
        refundAmountMinor = refundAmount !== undefined;
        status = normalizedStatus(external.status);
        gatewayPaymentId =
          textOrUndefined(external.payment_intent) ??
          textOrUndefined(object(external.charge).payment_intent);
      } else if (
        eventType.endsWith(".succeeded") ||
        (eventType === "checkout.session.completed" && external.payment_status === "paid")
      ) {
        status = "succeeded";
      } else if (eventType.includes("payment_failed")) {
        status = "failed";
      } else if (eventType.endsWith(".expired")) {
        status = "cancelled";
      } else {
        status = normalizedStatus(external.payment_status);
      }
    } else {
      const rawPaymentLink = object(payload.payment_link ?? payload.link ?? data.link);
      const rawPayment = object(payload.payment ?? data.payment);
      const rawRefund = object(payload.refund ?? data.refund);
      const paymentLink = object(rawPaymentLink.entity ?? rawPaymentLink);
      const paymentEntity = object(rawPayment.entity ?? rawPayment);
      const refundEntity = object(rawRefund.entity ?? rawRefund);
      external = Object.keys(paymentLink).length ? paymentLink : data;
      payment = paymentEntity;
      refund = refundEntity;
      currency = textOrUndefined(
        refund.currency ?? payment.currency ?? external.link_currency,
      )?.toUpperCase();
      const notes = object(external.notes ?? external.link_notes);
      const paymentNotes = object(payment.notes);
      const referenceId = uuidOrUndefined(external.reference_id ?? notes.payment_id);
      paymentId =
        referenceId ??
        uuidOrUndefined(notes.payment_id) ??
        uuidOrUndefined(paymentNotes.payment_id);
      reference =
        textOrUndefined(external.id) ??
        textOrUndefined(external.link_id) ??
        textOrUndefined(external.cf_link_id) ??
        textOrUndefined(payment.order_id) ??
        textOrUndefined(data.order_id);
      gatewayPaymentId =
        textOrUndefined(payment.id) ??
        textOrUndefined(payment.payment_id) ??
        textOrUndefined(payment.cf_payment_id);
      gatewayOrderId = textOrUndefined(payment.order_id) ?? textOrUndefined(data.order_id);
      if (eventType.toLowerCase().includes("refund")) {
        const refundNotes = object(refund.notes);
        refundId = uuidOrUndefined(refundNotes.refund_id) ?? uuidOrUndefined(refund.refund_id);
        refundReference =
          textOrUndefined(refund.id) ??
          textOrUndefined(refund.refund_id) ??
          textOrUndefined(refund.cf_refund_id);
        refundAmount = numberOrUndefined(refund.amount ?? refund.refund_amount);
        refundAmountMinor = refundAmount !== undefined && provider === "razorpay";
        status = normalizedStatus(refund.status ?? refund.refund_status ?? eventType);
        gatewayPaymentId =
          textOrUndefined(refund.payment_id) ??
          textOrUndefined(payment.id) ??
          textOrUndefined(payment.cf_payment_id);
      } else {
        status =
          normalizedStatus(
            external.status ?? external.link_status ?? payment.status ?? payment.payment_status,
          ) ?? normalizedStatus(eventType.replaceAll("_WEBHOOK", ""));
      }
    }
    const eventId =
      eventHeader?.trim().slice(0, 250) ||
      textOrUndefined(body.id) ||
      createHash("sha256").update(rawBody).digest("hex");
    return {
      eventId,
      eventType,
      currency,
      paymentId,
      reference,
      gatewayPaymentId,
      gatewayOrderId,
      status,
      refundId,
      refundReference,
      refundAmount,
      refundAmountMinor,
    };
  }

  private async findWebhookPayment(
    tx: Prisma.TransactionClient,
    config: { id: string; resortId: string; provider: string },
    event: NormalizedWebhook,
  ) {
    return tx.payment.findFirst({
      where: {
        resortId: config.resortId,
        gatewayConfigId: config.id,
        provider: config.provider,
        OR: [
          ...(event.paymentId ? [{ id: event.paymentId }] : []),
          ...(event.reference ? [{ providerReference: event.reference }] : []),
          ...(event.gatewayPaymentId ? [{ gatewayPaymentId: event.gatewayPaymentId }] : []),
          ...(event.gatewayOrderId ? [{ gatewayOrderId: event.gatewayOrderId }] : []),
        ],
      },
    });
  }

  private async applyRefundWebhook(
    tx: Prisma.TransactionClient,
    payment: { id: string; resortId: string; bookingId: string; currency: string },
    event: NormalizedWebhook,
  ): Promise<boolean> {
    const existing = await tx.refund.findFirst({
      where: {
        resortId: payment.resortId,
        paymentId: payment.id,
        OR: [
          ...(event.refundId ? [{ id: event.refundId }] : []),
          { providerReference: event.refundReference },
          { idempotencyKey: `webhook:${event.refundReference}` },
        ],
      },
    });
    const incomingStatus =
      event.status === "failed" ? "failed" : event.status === "succeeded" ? "succeeded" : "pending";
    const status =
      existing && isSettled(existing.status) && incomingStatus !== "succeeded"
        ? existing.status
        : incomingStatus;
    const refundAmount =
      event.refundAmount === undefined
        ? undefined
        : event.refundAmountMinor
          ? minorToMajor(event.refundAmount, event.currency ?? payment.currency)
          : event.refundAmount;
    if (!existing && (!refundAmount || refundAmount <= 0)) return false;
    const refund = existing
      ? await tx.refund.update({
          where: { id: existing.id },
          data: {
            status,
            providerReference: event.refundReference,
            ...(status !== "pending" ? { processedAt: new Date() } : {}),
          },
        })
      : await tx.refund.create({
          data: {
            resortId: payment.resortId,
            paymentId: payment.id,
            bookingId: payment.bookingId,
            idempotencyKey: `webhook:${event.refundReference}`,
            providerReference: event.refundReference,
            status,
            amount: new Prisma.Decimal(refundAmount ?? 0),
            currency: event.currency ?? payment.currency,
            reason: "Provider-reported refund",
            ...(status !== "pending" ? { processedAt: new Date() } : {}),
          },
        });
    await this.refreshBookingPaymentStatus(tx, payment.resortId, payment.bookingId);
    await tx.auditLog.create({
      data: {
        resortId: payment.resortId,
        action: `refund.${status}`,
        entityType: "refund",
        entityId: refund.id,
        afterData: { providerReference: event.refundReference, status },
      },
    });
    return true;
  }

  private async refreshBookingPaymentStatus(db: Db, resortId: string, bookingId: string) {
    const [booking, payments, refunds] = await Promise.all([
      db.booking.findFirst({ where: { id: bookingId, resortId }, select: { total: true } }),
      db.payment.findMany({
        where: { bookingId, resortId },
        select: { amount: true, status: true },
      }),
      db.refund.findMany({
        where: { bookingId, resortId },
        select: { amount: true, status: true },
      }),
    ]);
    if (!booking) return;
    const collected = payments
      .filter((payment) => isSettled(payment.status))
      .reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
    const refunded = refunds
      .filter((refund) => isSettled(refund.status))
      .reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0));
    const net = collected.sub(refunded).greaterThan(0)
      ? collected.sub(refunded)
      : new Prisma.Decimal(0);
    const failed = payments.some((payment) => payment.status === "failed");
    const paymentStatus = refunded.greaterThan(0)
      ? net.equals(0)
        ? "refunded"
        : "partially_refunded"
      : net.greaterThanOrEqualTo(booking.total)
        ? "paid"
        : net.greaterThan(0)
          ? "partial"
          : failed
            ? "failed"
            : "pending";
    await db.booking.updateMany({
      where: { id: bookingId, resortId },
      data: { paymentStatus },
    });
  }

  private netCollected(
    payments: Array<{
      amount: Prisma.Decimal;
      status: string;
      refunds?: Array<{ amount: Prisma.Decimal; status: string }>;
    }>,
  ) {
    return payments.reduce((total, payment) => {
      if (!isSettled(payment.status)) return total;
      const refunds = (payment.refunds ?? [])
        .filter((refund) => isSettled(refund.status))
        .reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0));
      return total.add(decimal(payment.amount).sub(refunds));
    }, new Prisma.Decimal(0));
  }

  private async existingCheckout(resortId: string, key: string, hash: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { resortId_idempotencyKey: { resortId, idempotencyKey: key } },
    });
    if (!payment) return null;
    if (payment.requestHash !== hash) {
      throw new ConflictException("Idempotency-Key was already used for a different payment");
    }
    return payment;
  }

  private checkoutResult(payment: {
    id: string;
    status: string;
    amount: Prisma.Decimal;
    currency: string;
    checkoutUrl: string | null;
  }) {
    return {
      paymentId: payment.id,
      status: payment.status,
      amount: Number(payment.amount),
      currency: payment.currency,
      checkoutUrl: payment.checkoutUrl,
    };
  }

  private async paymentReturnUrl(resortId: string, originValue: string | undefined) {
    const origin = optionalText(originValue, "Website origin", 255);
    if (!origin) throw new BadRequestException("Website origin is required for hosted checkout");
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      throw new BadRequestException("Website origin is invalid");
    }
    if (url.username || url.password || !["https:", "http:"].includes(url.protocol)) {
      throw new BadRequestException("Website origin is invalid");
    }
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
      throw new BadRequestException("Payment return origin must use HTTPS");
    }
    if (!local) {
      const domain = await this.prisma.resortDomain.findFirst({
        where: {
          resortId,
          domain: url.hostname.toLowerCase(),
          status: "verified",
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!domain) throw new BadRequestException("Website origin is not a verified resort domain");
    }
    return `${url.origin}/booking/payment-return`;
  }

  private credentials(
    provider: PaymentProvider,
    input: unknown,
    existing: { credentialsEncrypted: string } | null,
  ): GatewayCredentials {
    const values = object(input);
    const required =
      provider === "stripe"
        ? ["secretKey"]
        : provider === "razorpay"
          ? ["keyId", "keySecret"]
          : ["clientId", "clientSecret"];
    const previous = existing ? this.decryptCredentials(existing) : {};
    const credentials: GatewayCredentials = {};
    for (const key of required) {
      const value = optionalText(values[key], `Credential ${key}`, 1000) ?? previous[key];
      if (!value) throw new BadRequestException(`Credential ${key} is required`);
      credentials[key] = value;
    }
    return credentials;
  }

  private decryptCredentials(config: { credentialsEncrypted: string }): GatewayCredentials {
    try {
      return object(
        JSON.parse(this.encryption.decryptPaymentSecret(config.credentialsEncrypted)),
      ) as GatewayCredentials;
    } catch {
      throw new BadRequestException("Payment gateway credentials could not be decrypted");
    }
  }

  private async audit(
    resortId: string,
    actorId: string | null,
    action: string,
    entityType: string,
    entityId: string,
    afterData?: Prisma.InputJsonObject,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    await tx.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action,
        entityType,
        entityId,
        ...(afterData ? { afterData } : {}),
      },
    });
  }

  private parseDate(value: unknown, label: string): Date {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(`${label} must use YYYY-MM-DD format`);
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(`${label} is not valid`);
    }
    return date;
  }
}

function textOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value && value.length <= 250 ? value : undefined;
}

function uuidOrUndefined(value: unknown): string | undefined {
  const text = textOrUndefined(value);
  return text &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text)
    ? text
    : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function minorToMajor(amount: number, currency: string): number {
  let fractionDigits: number;
  try {
    fractionDigits =
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new BadRequestException("Webhook contains an unsupported payment currency");
  }
  return amount / 10 ** fractionDigits;
}
