import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Prisma } from "@prisma/client";
import { Queue } from "bullmq";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";
import { PlatformService } from "../platform/platform.service";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { COMMUNICATION_QUEUE } from "../common/queue/queue.module";
import { CommunicationChannel, CommunicationProviderClient } from "./communication-provider.client";

const CHANNELS: CommunicationChannel[] = ["email", "sms", "whatsapp"];
const CATEGORIES = ["transactional", "operational", "marketing"] as const;
const MAX_TEMPLATE_LENGTH = 10_000;

function requiredText(value: unknown, name: string, maximum = 200): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${name} is required and must be at most ${maximum} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, name: string, maximum = 200): string | null {
  if (value === undefined || value === null || value === "") return null;
  return requiredText(value, name, maximum);
}

function channelValue(value: unknown): CommunicationChannel {
  if (typeof value !== "string" || !CHANNELS.includes(value as CommunicationChannel)) {
    throw new BadRequestException("Unsupported communication channel");
  }
  return value as CommunicationChannel;
}

function objectValue(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1000) : "Communication provider failed";
}

function renderTemplate(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) throw new BadRequestException(`Unknown template variable: ${key}`);
    return value;
  });
}

function templateVariables(body: string, values: Record<string, string>): string[] {
  const keys = [...body.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)].map((match) => match[1]);
  return keys.map((key) => {
    const value = values[key];
    if (value === undefined) throw new BadRequestException(`Unknown template variable: ${key}`);
    return value;
  });
}

function unsubscribeToken(resortId: string, guestId: string, channel: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret)
    throw new ServiceUnavailableException("SESSION_SECRET is required for unsubscribe links");
  const payload = Buffer.from(`${resortId}:${guestId}:${channel}:marketing`).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function publicApiRoute(path: string): string {
  const base = process.env.COMMUNICATION_PUBLIC_API_URL;
  if (!base) {
    throw new ServiceUnavailableException(
      "COMMUNICATION_PUBLIC_API_URL is required for public communication links and callbacks",
    );
  }
  const url = new URL(base);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new ServiceUnavailableException("Communication callback URL must use HTTPS");
  }
  const prefix = process.env.API_PREFIX ?? "api";
  return `${url.origin}/${prefix}/v1/${path.replace(/^\/+/, "")}`;
}

function verifyUnsubscribeToken(token: string): {
  resortId: string;
  guestId: string;
  channel: CommunicationChannel;
} {
  const [payload, signature] = token.split(".");
  const secret = process.env.SESSION_SECRET;
  if (!payload || !signature || !secret) throw new BadRequestException("Invalid unsubscribe token");
  const expected = createHmac("sha256", secret).update(payload).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    throw new BadRequestException("Invalid unsubscribe token");
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new BadRequestException("Invalid unsubscribe token");
  }
  const [resortId, guestId, channel, purpose] = Buffer.from(payload, "base64url")
    .toString("utf8")
    .split(":");
  if (
    !resortId ||
    !guestId ||
    !CHANNELS.includes(channel as CommunicationChannel) ||
    purpose !== "marketing"
  ) {
    throw new BadRequestException("Invalid unsubscribe token");
  }
  return { resortId, guestId, channel: channel as CommunicationChannel };
}

@Injectable()
export class CommunicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: SecretEncryptionService,
    private readonly provider: CommunicationProviderClient,
    @InjectQueue(COMMUNICATION_QUEUE) private readonly queue: Queue,
    private readonly platform: PlatformService,
  ) {}

  async listConfigs(resortId: string) {
    const configs = await this.prisma.communicationConfig.findMany({
      where: { resortId },
      orderBy: { channel: "asc" },
    });
    return configs.map((config) => ({
      id: config.id,
      channel: config.channel,
      provider: config.provider,
      senderId: config.senderId,
      senderName: config.senderName,
      senderAddress: config.senderAddress,
      enabled: config.enabled,
      hasCredentials: Boolean(config.credentialsEncrypted),
      updatedAt: config.updatedAt,
    }));
  }

  async saveConfig(
    resortId: string,
    actorId: string,
    channelInput: unknown,
    body: Record<string, unknown>,
  ) {
    const channel = channelValue(channelInput);
    await this.assertChannelEntitlement(resortId, channel);
    const provider = requiredText(body.provider, "Provider", 40);
    const expectedProvider = { email: "smtp", sms: "twilio", whatsapp: "meta" }[channel];
    if (provider !== expectedProvider) {
      throw new BadRequestException(`${channel} must use the ${expectedProvider} provider`);
    }

    const existing = await this.prisma.communicationConfig.findUnique({
      where: { resortId_channel: { resortId, channel } },
    });
    let credentialsEncrypted = existing?.credentialsEncrypted;
    if (body.credentials !== undefined) {
      const submittedCredentials = objectValue(body.credentials, "Credentials");
      let existingCredentials: Record<string, unknown> = {};
      if (existing?.credentialsEncrypted) {
        existingCredentials = JSON.parse(
          this.encryption.decryptCommunicationSecret(existing.credentialsEncrypted),
        ) as Record<string, unknown>;
      }
      const credentials = { ...existingCredentials, ...submittedCredentials };
      this.validateCredentials(channel, credentials);
      credentialsEncrypted = this.encryption.encryptCommunicationSecret(
        JSON.stringify(credentials),
      );
    }
    if (!credentialsEncrypted) {
      throw new BadRequestException("Provider credentials are required");
    }

    const saved = await this.prisma.communicationConfig.upsert({
      where: { resortId_channel: { resortId, channel } },
      create: {
        resortId,
        channel,
        provider,
        senderId: optionalText(body.senderId, "Sender ID", 200),
        senderName: optionalText(body.senderName, "Sender name", 200),
        senderAddress: optionalText(body.senderAddress, "Sender address", 320),
        credentialsEncrypted,
        enabled: body.enabled === true,
      },
      update: {
        provider,
        ...(body.senderId !== undefined
          ? { senderId: optionalText(body.senderId, "Sender ID", 200) }
          : {}),
        ...(body.senderName !== undefined
          ? { senderName: optionalText(body.senderName, "Sender name", 200) }
          : {}),
        ...(body.senderAddress !== undefined
          ? { senderAddress: optionalText(body.senderAddress, "Sender address", 320) }
          : {}),
        ...(body.credentials !== undefined ? { credentialsEncrypted } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled === true } : {}),
      },
    });
    await this.audit(resortId, actorId, "communication.configured", saved.id, {
      channel,
      provider,
      enabled: saved.enabled,
    });
    return {
      id: saved.id,
      channel: saved.channel,
      provider: saved.provider,
      senderId: saved.senderId,
      senderName: saved.senderName,
      senderAddress: saved.senderAddress,
      enabled: saved.enabled,
      hasCredentials: true,
      updatedAt: saved.updatedAt,
    };
  }

  async listTemplates(resortId: string) {
    return this.prisma.messageTemplate.findMany({
      where: { resortId },
      orderBy: [{ code: "asc" }, { channel: "asc" }, { locale: "asc" }],
    });
  }

  async createTemplate(resortId: string, actorId: string, body: Record<string, unknown>) {
    const channel = channelValue(body.channel);
    await this.assertChannelEntitlement(resortId, channel);
    const data = this.templateData(body, channel);
    const template = await this.prisma.messageTemplate.create({
      data: { resortId, channel, ...data },
    });
    await this.audit(resortId, actorId, "communication.template_created", template.id, {
      code: template.code,
      channel,
      locale: template.locale,
    });
    return template;
  }

  async updateTemplate(
    resortId: string,
    actorId: string,
    templateId: string,
    body: Record<string, unknown>,
  ) {
    const existing = await this.prisma.messageTemplate.findFirst({
      where: { id: templateId, resortId },
    });
    if (!existing) throw new NotFoundException("Message template not found");
    const channel =
      body.channel === undefined ? channelValue(existing.channel) : channelValue(body.channel);
    await this.assertChannelEntitlement(resortId, channel);
    const data = this.templateData(
      {
        code: body.code ?? existing.code,
        category: body.category ?? existing.category,
        locale: body.locale ?? existing.locale,
        subject: body.subject !== undefined ? body.subject : existing.subject,
        body: body.body ?? existing.body,
        providerTemplateName:
          body.providerTemplateName !== undefined
            ? body.providerTemplateName
            : existing.providerTemplateName,
        approvalStatus: body.approvalStatus ?? existing.approvalStatus,
        active: body.active ?? existing.active,
      },
      channel,
    );
    const template = await this.prisma.messageTemplate.update({
      where: { id: existing.id },
      data: { channel, ...data },
    });
    await this.audit(resortId, actorId, "communication.template_updated", template.id, {
      code: template.code,
      channel,
      locale: template.locale,
    });
    return template;
  }

  async deleteTemplate(resortId: string, actorId: string, templateId: string) {
    const template = await this.prisma.messageTemplate.findFirst({
      where: { id: templateId, resortId },
      select: { id: true, channel: true },
    });
    if (!template) throw new NotFoundException("Message template not found");
    await this.assertChannelEntitlement(resortId, channelValue(template.channel));
    await this.prisma.messageTemplate.delete({ where: { id: template.id } });
    await this.audit(resortId, actorId, "communication.template_deleted", template.id, {});
  }

  async listMessages(resortId: string, limitInput?: string) {
    const limit = Math.min(Math.max(Number(limitInput ?? 50) || 50, 1), 200);
    return this.prisma.notification.findMany({
      where: { resortId },
      include: {
        guest: { select: { firstName: true, lastName: true, email: true, phone: true } },
        template: { select: { code: true, locale: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  async listGuestConsents(resortId: string, guestId: string) {
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    return this.prisma.guestCommunicationConsent.findMany({
      where: { resortId, guestId, purpose: "marketing" },
      orderBy: { createdAt: "desc" },
    });
  }

  async listConsents(resortId: string) {
    const records = await this.prisma.guestCommunicationConsent.findMany({
      where: { resortId, purpose: "marketing" },
      orderBy: { createdAt: "desc" },
      take: 5000,
      include: { guest: { select: { firstName: true, lastName: true, email: true, phone: true } } },
    });
    const latest = new Map<string, (typeof records)[number]>();
    for (const record of records) {
      const key = `${record.guestId}:${record.channel}`;
      if (!latest.has(key)) latest.set(key, record);
    }
    return [...latest.values()];
  }

  async retryMessage(resortId: string, actorId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, resortId },
    });
    if (!notification) throw new NotFoundException("Communication record not found");
    await this.assertChannelEntitlement(resortId, channelValue(notification.channel));
    if (notification.status !== "failed") {
      throw new BadRequestException("Only failed messages can be retried manually");
    }
    if (
      notification.marketing &&
      notification.guestId &&
      !(await this.hasMarketingConsent(
        resortId,
        notification.guestId,
        channelValue(notification.channel),
      ))
    ) {
      throw new ForbiddenException("Guest has not consented to marketing on this channel");
    }
    await this.prisma.notification.update({
      where: { id: notification.id },
      data: {
        status: "queued",
        attempts: 0,
        failedAt: null,
        nextAttemptAt: null,
        lastError: null,
      },
    });
    await this.queue.add(
      "deliver",
      { notificationId: notification.id },
      {
        jobId: `${notification.id}-manual-retry-${Date.now()}`,
        attempts: notification.maxAttempts,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      },
    );
    await this.audit(resortId, actorId, "communication.retried", notification.id, {});
    return { id: notification.id, status: "queued" };
  }

  async sendManual(
    resortId: string,
    actorId: string,
    body: Record<string, unknown>,
    idempotencyKey: unknown,
  ) {
    const key = requiredText(idempotencyKey, "Idempotency-Key", 120);
    const channel = channelValue(body.channel);
    await this.assertChannelEntitlement(resortId, channel);
    const guestId = requiredText(body.guestId, "Guest ID", 36);
    const code = requiredText(body.templateCode, "Template code", 100);
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, resortId, status: "active", deletedAt: null },
      include: { preference: true },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    const locale = optionalText(body.locale, "Locale", 20) ?? guest.preferredLanguage ?? "en";
    const template = await this.findTemplate(resortId, channel, code, locale);
    if (!template)
      throw new NotFoundException("No active template exists for this channel and language");
    if (
      template.category === "marketing" &&
      !(await this.hasMarketingConsent(resortId, guestId, channel))
    ) {
      throw new ForbiddenException("Guest has not consented to marketing on this channel");
    }
    const recipient = this.recipientFor(channel, guest.email, guest.phone);
    const bookingId = optionalText(body.bookingId, "Booking ID", 36);
    const booking = bookingId
      ? await this.prisma.booking.findFirst({
          where: { id: bookingId, resortId, guestId },
          select: {
            id: true,
            reference: true,
            checkIn: true,
            checkOut: true,
            total: true,
            currency: true,
            paymentStatus: true,
          },
        })
      : null;
    if (bookingId && !booking) throw new NotFoundException("Guest booking not found");
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { name: true, timezone: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    const values = this.templateValues(guest, resort, booking);
    let renderedBody = renderTemplate(template.body, values);
    if (template.category === "marketing" && channel === "sms") {
      renderedBody = `${renderedBody.trim()} Reply STOP to opt out.`;
    }
    const renderedSubject = template.subject ? renderTemplate(template.subject, values) : null;
    const whatsappParameters =
      channel === "whatsapp" ? templateVariables(template.body, values) : undefined;
    return this.enqueueMessage({
      resortId,
      actorId,
      guestId,
      bookingId: booking?.id ?? null,
      templateId: template.id,
      channel,
      type: template.code,
      category: template.category,
      locale: template.locale,
      recipient,
      subject: renderedSubject,
      body: renderedBody,
      marketing: template.category === "marketing",
      idempotencyKey: key,
      payload: {
        whatsappTemplateName: template.providerTemplateName,
        whatsappParameters,
      },
    });
  }

  async enqueueGuestRequestAlerts(requestId: string): Promise<number> {
    if (process.env.GUEST_REQUEST_ALERTS_ENABLED !== "true") return 0;

    const request = await this.prisma.serviceRequest.findFirst({
      where: { id: requestId },
      select: {
        id: true,
        resortId: true,
        requestType: true,
        details: true,
        guest: { select: { firstName: true, lastName: true } },
        booking: { select: { reference: true } },
        resort: { select: { name: true, slug: true } },
      },
    });
    if (!request) throw new NotFoundException("Guest request not found");

    const details =
      request.details && typeof request.details === "object" && !Array.isArray(request.details)
        ? JSON.stringify(request.details).slice(0, 2000)
        : "";
    const guestName = request.guest
      ? `${request.guest.firstName} ${request.guest.lastName}`.trim()
      : "Guest";
    const bookingReference = request.booking?.reference ?? "No reservation reference";
    const values = {
      resortName: request.resort.name,
      requestType: request.requestType.replaceAll("_", " "),
      guestName,
      bookingReference,
      details,
    };
    let queued = 0;

    if (process.env.GUEST_REQUEST_ALERT_EMAIL_ENABLED !== "false") {
      const staff = await this.prisma.userRole.findMany({
        where: {
          resortId: request.resortId,
          status: "active",
          role: {
            status: "active",
            permissions: {
              some: { permission: { code: "bookings.read", status: "active" } },
            },
          },
          user: {
            status: "active",
            deletedAt: null,
            staff: {
              some: { resortId: request.resortId, status: "active", deletedAt: null },
            },
          },
        },
        select: { user: { select: { email: true } } },
      });
      const recipients = [...new Set(staff.map(({ user }) => user.email.trim()).filter(Boolean))];
      for (const recipient of recipients) {
        const keyHash = createHash("sha256")
          .update(recipient.toLowerCase())
          .digest("hex")
          .slice(0, 32);
        await this.enqueueMessage({
          resortId: request.resortId,
          actorId: null,
          guestId: null,
          bookingId: null,
          templateId: null,
          channel: "email",
          type: "guest_service_request_alert",
          category: "operational",
          locale: "en",
          recipient,
          subject: `New guest request · ${request.resort.name}`,
          body: [
            `A new guest request was submitted to ${request.resort.name}.`,
            `Request: ${values.requestType}`,
            `Guest: ${guestName}`,
            `Reservation: ${bookingReference}`,
            `Details: ${details || "No additional details"}`,
            "Open the resort operations dashboard to review and update this request.",
          ].join("\n"),
          marketing: false,
          idempotencyKey: `guest_request:${request.id}:email:${keyHash}`,
          payload: {},
        });
        queued += 1;
      }
    }

    if (process.env.GUEST_REQUEST_ALERT_WHATSAPP_ENABLED === "true") {
      const recipientsBySlug = JSON.parse(
        process.env.GUEST_REQUEST_ALERT_WHATSAPP_RECIPIENTS_JSON ?? "{}",
      ) as Record<string, string[]>;
      const recipients = recipientsBySlug[request.resort.slug] ?? [];
      if (recipients.length === 0) {
        throw new ServiceUnavailableException(
          `No WhatsApp alert recipients are configured for resort ${request.resort.slug}`,
        );
      }
      const locale = process.env.GUEST_REQUEST_ALERT_WHATSAPP_LOCALE ?? "en_US";
      const code =
        process.env.GUEST_REQUEST_ALERT_WHATSAPP_TEMPLATE_CODE ?? "guest_service_request_alert";
      const template = await this.findTemplate(request.resortId, "whatsapp", code, locale);
      if (!template || template.locale !== locale || !template.providerTemplateName) {
        throw new ServiceUnavailableException(
          "An active, approved WhatsApp alert template is required for the configured locale",
        );
      }
      if (template.category === "marketing") {
        throw new ServiceUnavailableException(
          "Guest request alerts cannot use a marketing template",
        );
      }
      const whatsappParameters = templateVariables(template.body, {
        resortName: request.resort.name,
        requestType: values.requestType,
        bookingReference,
        guestName,
      });
      for (const recipient of recipients) {
        const keyHash = createHash("sha256").update(recipient).digest("hex").slice(0, 32);
        await this.enqueueMessage({
          resortId: request.resortId,
          actorId: null,
          guestId: null,
          bookingId: null,
          templateId: template.id,
          channel: "whatsapp",
          type: "guest_service_request_alert",
          category: "operational",
          locale: template.locale,
          recipient: recipient.slice(1),
          subject: null,
          body: renderTemplate(template.body, {
            resortName: request.resort.name,
            requestType: values.requestType,
            bookingReference,
            guestName,
          }),
          marketing: false,
          idempotencyKey: `guest_request:${request.id}:whatsapp:${keyHash}`,
          payload: { whatsappTemplateName: template.providerTemplateName, whatsappParameters },
        });
        queued += 1;
      }
    }

    if (queued === 0) {
      throw new ServiceUnavailableException("No eligible staff recipients are configured");
    }
    return queued;
  }

  async setConsent(
    resortId: string,
    guestId: string,
    channelInput: unknown,
    granted: boolean,
    source: string,
    actorId: string | null,
  ) {
    const channel = channelValue(channelInput);
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, resortId, deletedAt: null, status: "active" },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    const consent = await this.prisma.guestCommunicationConsent.create({
      data: {
        resortId,
        guestId,
        channel,
        purpose: "marketing",
        granted,
        source: requiredText(source, "Consent source", 60),
      },
    });
    await this.audit(resortId, actorId, "communication.consent_updated", guestId, {
      channel,
      purpose: "marketing",
      granted,
      source,
    });
    return consent;
  }

  async unsubscribe(token: string) {
    const verified = verifyUnsubscribeToken(token);
    const guest = await this.prisma.guest.findFirst({
      where: {
        id: verified.guestId,
        resortId: verified.resortId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    await this.setConsent(
      verified.resortId,
      verified.guestId,
      verified.channel,
      false,
      "unsubscribe_link",
      null,
    );
    return { unsubscribed: true, channel: verified.channel };
  }

  async recordTwilioStatus(notificationId: string, body: Record<string, unknown>) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, channel: "sms" },
      select: { id: true, status: true },
    });
    if (!notification) throw new NotFoundException("SMS message not found");
    const status = requiredText(body.MessageStatus ?? body.SmsStatus, "Twilio message status", 40);
    const errorCode =
      body.ErrorCode === undefined || body.ErrorCode === null
        ? null
        : String(body.ErrorCode).slice(0, 40);
    const providerMessageId = optionalText(body.MessageSid, "Twilio message ID", 100);
    const statusMap: Record<string, string> = {
      accepted: "sent",
      queued: "sent",
      sending: "sent",
      sent: "sent",
      delivered: "delivered",
      undelivered: "failed",
      failed: "failed",
    };
    const nextStatus = statusMap[status];
    if (!nextStatus) throw new BadRequestException("Unsupported Twilio delivery status");
    if (
      notification.status === "delivered" ||
      (notification.status === "failed" && nextStatus !== "delivered")
    ) {
      return { status: notification.status };
    }
    const updated = await this.prisma.notification.update({
      where: { id: notification.id },
      data: {
        status: nextStatus,
        ...(providerMessageId ? { providerMessageId } : {}),
        ...(nextStatus === "delivered" ? { deliveredAt: new Date() } : {}),
        ...(nextStatus === "failed"
          ? {
              failedAt: new Date(),
              lastError: errorCode
                ? `Twilio delivery error ${errorCode}`
                : "Twilio delivery failed",
            }
          : {}),
      },
      select: { status: true },
    });
    return updated;
  }

  async handleTwilioStatus(
    notificationId: string,
    body: Record<string, unknown>,
    signature: string | undefined,
  ) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, channel: "sms" },
      select: { resortId: true },
    });
    if (!notification) throw new NotFoundException("SMS message not found");
    const config = await this.prisma.communicationConfig.findUnique({
      where: { resortId_channel: { resortId: notification.resortId, channel: "sms" } },
    });
    if (!config) throw new NotFoundException("SMS provider configuration not found");
    const credentials = JSON.parse(
      this.encryption.decryptCommunicationSecret(config.credentialsEncrypted),
    ) as Record<string, unknown>;
    const authToken = requiredText(credentials.authToken, "Twilio auth token", 200);
    this.verifyTwilioSignature(
      signature,
      publicApiRoute(`communications/webhooks/twilio/status/${notificationId}`),
      body,
      authToken,
    );
    return this.recordTwilioStatus(notificationId, body);
  }

  async handleTwilioInbound(body: Record<string, unknown>, signature: string | undefined) {
    const recipient = requiredText(body.To, "Twilio recipient", 40);
    const sender = requiredText(body.From, "Twilio sender", 40);
    const text = typeof body.Body === "string" ? body.Body.trim().toUpperCase() : "";
    const shouldOptOut = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"].includes(text);
    const configs = await this.prisma.communicationConfig.findMany({
      where: { channel: "sms", enabled: true },
    });
    for (const config of configs) {
      const credentials = JSON.parse(
        this.encryption.decryptCommunicationSecret(config.credentialsEncrypted),
      ) as Record<string, unknown>;
      const configuredSender = String(config.senderId ?? credentials.fromNumber ?? "");
      if (configuredSender !== recipient) continue;
      const authToken = requiredText(credentials.authToken, "Twilio auth token", 200);
      this.verifyTwilioSignature(
        signature,
        publicApiRoute("communications/webhooks/twilio/inbound"),
        body,
        authToken,
      );
      if (!shouldOptOut) return { received: true, optedOut: false };
      const digits = sender.replace(/[^\d]/g, "");
      const candidates = [...new Set([sender, digits, `+${digits}`])];
      const guest = await this.prisma.guest.findFirst({
        where: {
          resortId: config.resortId,
          deletedAt: null,
          status: "active",
          OR: [{ phone: sender }, { phoneNormalized: { in: candidates } }],
        },
        select: { id: true },
      });
      if (guest) {
        await this.setConsent(config.resortId, guest.id, "sms", false, "twilio_keyword", null);
      }
      return { received: true, optedOut: Boolean(guest) };
    }
    throw new ForbiddenException("Twilio sender configuration was not recognized");
  }

  async handleMetaWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!rawBody?.length) throw new BadRequestException("Raw Meta webhook body is required");
    const secret = process.env.META_APP_SECRET;
    if (!secret) throw new ServiceUnavailableException("META_APP_SECRET is not configured");
    if (!signature?.startsWith("sha256="))
      throw new ForbiddenException("Meta webhook signature is missing");
    const expected = createHmac("sha256", secret).update(rawBody).digest();
    let actual: Buffer;
    try {
      actual = Buffer.from(signature.slice("sha256=".length), "hex");
    } catch {
      throw new ForbiddenException("Meta webhook signature is invalid");
    }
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new ForbiddenException("Meta webhook signature is invalid");
    }
    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw new BadRequestException("Meta webhook body is not valid JSON");
    }
    await this.recordMetaStatuses(body);
    await this.processMetaOptOut(body);
    return { received: true };
  }

  async recordMetaStatuses(body: unknown) {
    if (!body || typeof body !== "object")
      throw new BadRequestException("Invalid Meta webhook body");
    const root = body as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            statuses?: Array<{ id?: string; status?: string; errors?: Array<{ title?: string }> }>;
          };
        }>;
      }>;
    };
    const statuses =
      root.entry?.flatMap(
        (entry) => entry.changes?.flatMap((change) => change.value?.statuses ?? []) ?? [],
      ) ?? [];
    const statusMap: Record<string, string> = {
      sent: "sent",
      delivered: "delivered",
      read: "delivered",
      failed: "failed",
    };
    for (const status of statuses) {
      if (!status.id || !status.status) continue;
      const notification = await this.prisma.notification.findFirst({
        where: { providerMessageId: status.id, channel: "whatsapp" },
        select: { id: true, status: true },
      });
      if (!notification) continue;
      const nextStatus = statusMap[status.status];
      if (!nextStatus) continue;
      if (
        notification.status === "delivered" ||
        (notification.status === "failed" && nextStatus !== "delivered")
      ) {
        continue;
      }
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: nextStatus,
          ...(nextStatus === "delivered" ? { deliveredAt: new Date() } : {}),
          ...(nextStatus === "failed"
            ? {
                failedAt: new Date(),
                lastError:
                  status.errors?.[0]?.title?.slice(0, 1000) ?? "Meta WhatsApp delivery failed",
              }
            : {}),
        },
      });
    }
    return { processed: statuses.length };
  }

  async enqueueBookingEvent(
    resortId: string,
    bookingId: string,
    event: string,
    idempotencyScope = bookingId,
    paymentInfo?: {
      amount: Prisma.Decimal;
      currency: string;
      providerReference: string;
      paymentMethod: string | null;
    },
  ) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, resortId },
      include: {
        guest: { include: { preference: true } },
      },
    });
    if (!booking) throw new NotFoundException("Booking not found");
    const locale = booking.guest.preferredLanguage ?? "en";
    const templates = await this.prisma.messageTemplate.findMany({
      where: {
        resortId,
        code: event,
        active: true,
        category: { in: ["transactional", "operational"] },
        locale: { in: [...new Set([locale, "en"])] },
      },
      orderBy: { locale: "asc" },
    });
    const configs = await this.prisma.communicationConfig.findMany({
      where: { resortId, enabled: true },
      select: { channel: true },
    });
    const enabled = new Set(configs.map((config) => config.channel));
    const selected = new Map<string, (typeof templates)[number]>();
    for (const template of templates) {
      if (!enabled.has(template.channel)) continue;
      const current = selected.get(template.channel);
      if (!current || template.locale === locale) selected.set(template.channel, template);
    }
    const available = [...selected.values()];
    const created: string[] = [];
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId },
      select: { name: true, timezone: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    for (const template of available) {
      if (template.channel === "whatsapp" && template.approvalStatus !== "approved") continue;
      const channel = channelValue(template.channel);
      const recipient = this.recipientFor(channel, booking.guest.email, booking.guest.phone);
      const values = this.templateValues(booking.guest, resort, booking, paymentInfo);
      const whatsappParameters =
        channel === "whatsapp" ? templateVariables(template.body, values) : undefined;
      const renderedBody = renderTemplate(template.body, values);
      const notification = await this.enqueueMessage({
        resortId,
        actorId: null,
        guestId: booking.guestId,
        bookingId,
        templateId: template.id,
        channel,
        type: event,
        category: template.category,
        locale: template.locale,
        recipient,
        subject: template.subject ? renderTemplate(template.subject, values) : null,
        body: renderedBody,
        marketing: false,
        idempotencyKey: `${event}:${idempotencyScope}:${channel}:${template.locale}`,
        payload: {
          whatsappTemplateName: template.providerTemplateName,
          whatsappParameters,
        },
      });
      created.push(notification.id);
    }
    return created;
  }

  async enqueueAutomationMessage(
    resortId: string,
    guestId: string,
    bookingId: string | null,
    channelInput: unknown,
    templateCodeInput: unknown,
    idempotencyKey: string,
  ) {
    const channel = channelValue(channelInput);
    const templateCode = requiredText(templateCodeInput, "Template code", 100);
    const guest = await this.prisma.guest.findFirst({
      where: { id: guestId, resortId, status: "active", deletedAt: null },
      include: { preference: true },
    });
    if (!guest) throw new NotFoundException("Guest not found");
    const locale = guest.preferredLanguage ?? "en";
    const template = await this.findTemplate(resortId, channel, templateCode, locale);
    if (!template) {
      throw new NotFoundException(
        `No active ${channel} template exists for workflow template code ${templateCode}`,
      );
    }
    const booking = bookingId
      ? await this.prisma.booking.findFirst({
          where: { id: bookingId, resortId, guestId, deletedAt: null },
          select: {
            id: true,
            reference: true,
            checkIn: true,
            checkOut: true,
            total: true,
            currency: true,
            paymentStatus: true,
          },
        })
      : null;
    if (bookingId && !booking) throw new NotFoundException("Guest booking not found");
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
      select: { name: true, timezone: true },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    const values = this.templateValues(guest, resort, booking);
    const whatsappParameters =
      channel === "whatsapp" ? templateVariables(template.body, values) : undefined;
    let body = renderTemplate(template.body, values);
    if (template.category === "marketing" && channel === "sms") {
      body = `${body.trim()} Reply STOP to opt out.`;
    }
    return this.enqueueMessage({
      resortId,
      actorId: null,
      guestId,
      bookingId: booking?.id ?? null,
      templateId: template.id,
      channel,
      type: template.code,
      category: template.category,
      locale: template.locale,
      recipient: this.recipientFor(channel, guest.email, guest.phone),
      subject: template.subject ? renderTemplate(template.subject, values) : null,
      body,
      marketing: template.category === "marketing",
      idempotencyKey,
      payload: {
        whatsappTemplateName: template.providerTemplateName,
        whatsappParameters,
      },
    });
  }

  async enqueuePaymentEvent(resortId: string, paymentId: string, event: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, resortId, status: "succeeded" },
      select: {
        id: true,
        bookingId: true,
        amount: true,
        currency: true,
        providerReference: true,
        paymentMethod: true,
        booking: { include: { guest: true } },
      },
    });
    if (!payment) return [];
    return this.enqueueBookingEvent(resortId, payment.bookingId, event, paymentId, {
      amount: payment.amount,
      currency: payment.currency,
      providerReference: payment.providerReference,
      paymentMethod: payment.paymentMethod,
    });
  }

  async scanEvents() {
    const now = new Date();
    const recent = new Date(now.getTime() - 48 * 60 * 60_000);
    const resorts = await this.prisma.resort.findMany({
      where: { status: "active", deletedAt: null },
      select: { id: true, timezone: true },
    });
    let queued = await this.recoverQueuedMessages();
    for (const resort of resorts) {
      const bookings = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          deletedAt: null,
          createdAt: { gte: recent },
          status: { in: ["pending", "confirmed"] },
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of bookings) {
        queued += (await this.enqueueBookingEvent(resort.id, booking.id, "booking_confirmation"))
          .length;
      }

      const cancelled = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          deletedAt: null,
          updatedAt: { gte: recent },
          status: { in: ["cancelled", "canceled"] },
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of cancelled) {
        queued += (
          await this.enqueueBookingEvent(resort.id, booking.id, "cancellation_confirmation")
        ).length;
      }

      const statusUpdates = await this.prisma.auditLog.findMany({
        where: {
          resortId: resort.id,
          entityType: "booking",
          action: "booking.status.updated",
          createdAt: { gte: recent },
        },
        select: { id: true, entityId: true, afterData: true },
        take: 100,
      });
      for (const update of statusUpdates) {
        const status =
          update.afterData &&
          typeof update.afterData === "object" &&
          !Array.isArray(update.afterData)
            ? (update.afterData as Record<string, unknown>).status
            : null;
        if (status === "cancelled" || status === "no_show") continue;
        queued += (
          await this.enqueueBookingEvent(
            resort.id,
            update.entityId,
            "booking_status_update",
            update.id,
          )
        ).length;
      }

      const payments = await this.prisma.payment.findMany({
        where: { resortId: resort.id, status: "succeeded", updatedAt: { gte: recent } },
        select: { id: true },
        take: 100,
      });
      for (const payment of payments) {
        queued += (await this.enqueuePaymentEvent(resort.id, payment.id, "payment_confirmation"))
          .length;
      }

      const currentDay = this.dateKey(now, resort.timezone);
      const tomorrow = this.shiftDateKey(currentDay, 1);
      const threeDays = this.shiftDateKey(currentDay, 3);
      const yesterday = this.shiftDateKey(currentDay, -1);
      const bookingReminders = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          status: { in: ["pending", "confirmed"] },
          checkIn: new Date(`${threeDays}T00:00:00.000Z`),
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of bookingReminders) {
        queued += (await this.enqueueBookingEvent(resort.id, booking.id, "booking_reminder"))
          .length;
      }
      const checkIns = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          status: { in: ["confirmed", "checked_in"] },
          checkIn: new Date(`${currentDay}T00:00:00.000Z`),
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of checkIns) {
        queued += (await this.enqueueBookingEvent(resort.id, booking.id, "checkin_information"))
          .length;
      }
      const arrivals = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          status: "confirmed",
          checkIn: new Date(`${tomorrow}T00:00:00.000Z`),
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of arrivals) {
        queued += (await this.enqueueBookingEvent(resort.id, booking.id, "pre_arrival")).length;
      }
      const departures = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          status: "confirmed",
          checkOut: new Date(`${tomorrow}T00:00:00.000Z`),
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of departures) {
        queued += (await this.enqueueBookingEvent(resort.id, booking.id, "checkout_reminder"))
          .length;
      }
      const feedback = await this.prisma.booking.findMany({
        where: {
          resortId: resort.id,
          status: "checked_out",
          checkOut: new Date(`${yesterday}T00:00:00.000Z`),
        },
        select: { id: true },
        take: 100,
      });
      for (const booking of feedback) {
        queued += (await this.enqueueBookingEvent(resort.id, booking.id, "feedback_request"))
          .length;
      }
    }
    return queued;
  }

  private async recoverQueuedMessages(): Promise<number> {
    const notifications = await this.prisma.notification.findMany({
      where: {
        status: { in: ["queued", "retrying"] },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }],
      },
      select: { id: true, maxAttempts: true },
      take: 500,
    });
    for (const notification of notifications) {
      await this.queue.add(
        "deliver",
        { notificationId: notification.id },
        {
          jobId: notification.id,
          attempts: notification.maxAttempts,
          backoff: { type: "exponential", delay: 30_000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      );
    }
    return notifications.length;
  }

  async processDelivery(notificationId: string, attempt: number) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId },
      include: { template: true },
    });
    if (!notification) throw new NotFoundException("Communication record not found");
    if (["sent", "delivered", "suppressed"].includes(notification.status)) return;
    if (notification.marketing && notification.guestId) {
      const consent = await this.hasMarketingConsent(
        notification.resortId,
        notification.guestId,
        channelValue(notification.channel),
      );
      if (!consent) {
        await this.prisma.notification.update({
          where: { id: notification.id },
          data: {
            status: "suppressed",
            lastError: "Marketing consent was withdrawn before delivery",
          },
        });
        return;
      }
    }
    await this.prisma.notification.update({
      where: { id: notification.id },
      data: { status: "sending", attempts: attempt, lastError: null },
    });
    try {
      const config = await this.prisma.communicationConfig.findUnique({
        where: {
          resortId_channel: {
            resortId: notification.resortId,
            channel: notification.channel,
          },
        },
      });
      if (!config?.enabled) {
        throw new ServiceUnavailableException("Communication channel is not enabled");
      }
      const credentials = JSON.parse(
        this.encryption.decryptCommunicationSecret(config.credentialsEncrypted),
      ) as Record<string, unknown>;
      const payload =
        notification.payload &&
        typeof notification.payload === "object" &&
        !Array.isArray(notification.payload)
          ? (notification.payload as Record<string, unknown>)
          : {};
      const whatsappParameters = Array.isArray(payload.whatsappParameters)
        ? payload.whatsappParameters.filter((value): value is string => typeof value === "string")
        : undefined;
      const result = await this.provider.send(
        {
          channel: channelValue(notification.channel),
          recipient: notification.recipient ?? "",
          body: notification.body,
          subject: notification.subject,
          senderName: config.senderName,
          senderAddress: config.senderAddress,
          senderId: config.senderId,
          credentials,
          whatsappTemplateName:
            typeof payload.whatsappTemplateName === "string" ? payload.whatsappTemplateName : null,
          whatsappLocale: notification.locale,
          whatsappParameters,
          unsubscribeUrl:
            typeof payload.unsubscribeUrl === "string" ? payload.unsubscribeUrl : null,
          ...(notification.channel === "sms"
            ? {
                statusCallbackUrl: publicApiRoute(
                  `communications/webhooks/twilio/status/${notification.id}`,
                ),
              }
            : {}),
        },
        config.provider,
      );
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: "sent",
          providerMessageId: result.messageId,
          sentAt: new Date(),
          nextAttemptAt: null,
          lastError: null,
        },
      });
    } catch (error) {
      const message = safeError(error);
      const canRetry = attempt < notification.maxAttempts;
      const delay = Math.min(60 * 60_000, 30_000 * 2 ** (attempt - 1));
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: canRetry ? "retrying" : "failed",
          lastError: message,
          failedAt: canRetry ? null : new Date(),
          nextAttemptAt: canRetry ? new Date(Date.now() + delay) : null,
        },
      });
      throw error;
    }
  }

  private async enqueueMessage(input: {
    resortId: string;
    actorId: string | null;
    guestId: string | null;
    bookingId: string | null;
    templateId: string | null;
    channel: CommunicationChannel;
    type: string;
    category: string;
    locale: string;
    recipient: string;
    subject: string | null;
    body: string;
    marketing: boolean;
    idempotencyKey: string;
    payload: Record<string, unknown>;
  }) {
    if (!input.recipient) throw new BadRequestException("A recipient contact is required");
    if (
      input.marketing &&
      input.guestId &&
      !(await this.hasMarketingConsent(input.resortId, input.guestId, input.channel))
    ) {
      throw new ForbiddenException("Guest has not consented to marketing on this channel");
    }
    const payload = { ...input.payload };
    let messageBody = input.body;
    if (input.marketing && input.guestId && input.channel === "email") {
      const token = unsubscribeToken(input.resortId, input.guestId, input.channel);
      const unsubscribeUrl = `${publicApiRoute("communications/unsubscribe")}?token=${encodeURIComponent(token)}`;
      messageBody = `${messageBody}\n\nUnsubscribe: ${unsubscribeUrl}`;
      payload.unsubscribeUrl = unsubscribeUrl;
    }
    const existing = await this.prisma.notification.findUnique({
      where: {
        resortId_idempotencyKey: {
          resortId: input.resortId,
          idempotencyKey: input.idempotencyKey,
        },
      },
      select: { id: true, status: true },
    });
    if (existing) return existing;
    const config = await this.prisma.communicationConfig.findUnique({
      where: {
        resortId_channel: {
          resortId: input.resortId,
          channel: input.channel,
        },
      },
      select: { enabled: true },
    });
    if (!config?.enabled) {
      throw new ServiceUnavailableException(`${input.channel} communication is not enabled`);
    }

    let notification;
    try {
      notification = await this.prisma.notification.create({
        data: {
          resortId: input.resortId,
          guestId: input.guestId,
          bookingId: input.bookingId,
          templateId: input.templateId,
          channel: input.channel,
          type: input.type,
          category: input.category,
          locale: input.locale,
          recipient: input.recipient,
          status: "queued",
          subject: input.subject,
          body: messageBody,
          marketing: input.marketing,
          idempotencyKey: input.idempotencyKey,
          payload: payload as Prisma.InputJsonObject,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const duplicate = await this.prisma.notification.findUnique({
          where: {
            resortId_idempotencyKey: {
              resortId: input.resortId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          select: { id: true, status: true },
        });
        if (duplicate) return duplicate;
      }
      throw error;
    }
    await this.audit(input.resortId, input.actorId, "communication.queued", notification.id, {
      channel: input.channel,
      type: input.type,
      category: input.category,
    });
    try {
      await this.queue.add(
        "deliver",
        { notificationId: notification.id },
        {
          jobId: notification.id,
          attempts: notification.maxAttempts,
          backoff: { type: "exponential", delay: 30_000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      );
    } catch (error) {
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: { status: "failed", failedAt: new Date(), lastError: safeError(error) },
      });
      throw new ServiceUnavailableException("Unable to enqueue communication delivery");
    }
    return notification;
  }

  private templateData(body: Record<string, unknown>, channel: CommunicationChannel) {
    const category = requiredText(body.category, "Category", 40);
    if (!CATEGORIES.includes(category as (typeof CATEGORIES)[number])) {
      throw new BadRequestException("Unsupported template category");
    }
    const approvalStatus =
      channel === "whatsapp"
        ? requiredText(body.approvalStatus ?? "pending", "Approval status", 40)
        : "not_required";
    const allowedApproval =
      channel === "whatsapp" ? ["pending", "approved", "rejected"] : ["not_required"];
    if (!allowedApproval.includes(approvalStatus)) {
      throw new BadRequestException("Approval status is invalid for this channel");
    }
    const messageBody = requiredText(body.body, "Template body", MAX_TEMPLATE_LENGTH);
    const providerTemplateName = optionalText(
      body.providerTemplateName,
      "Provider template name",
      512,
    );
    if (channel === "whatsapp" && approvalStatus === "approved" && !providerTemplateName) {
      throw new BadRequestException("An approved WhatsApp template name is required");
    }
    return {
      code: requiredText(body.code, "Template code", 100),
      category,
      locale: requiredText(body.locale ?? "en", "Locale", 20),
      subject: channel === "email" ? optionalText(body.subject, "Subject", 300) : null,
      body: messageBody,
      providerTemplateName,
      approvalStatus,
      active: body.active !== false,
    };
  }

  private validateCredentials(channel: CommunicationChannel, credentials: Record<string, unknown>) {
    if (channel === "email") {
      if (
        (credentials.host !== undefined && typeof credentials.host !== "string") ||
        (credentials.user !== undefined && typeof credentials.user !== "string") ||
        (credentials.password !== undefined && typeof credentials.password !== "string")
      ) {
        throw new BadRequestException("SMTP credentials must be strings");
      }
    } else if (channel === "sms") {
      requiredText(credentials.accountSid, "Twilio account SID", 100);
      requiredText(credentials.authToken, "Twilio auth token", 200);
      if (!credentials.messagingServiceSid && !credentials.fromNumber) {
        throw new BadRequestException("Twilio Messaging Service SID or from number is required");
      }
    } else {
      requiredText(credentials.accessToken, "Meta access token", 4000);
      requiredText(credentials.phoneNumberId, "Meta phone number ID", 100);
      requiredText(credentials.graphApiVersion, "Meta Graph API version", 20);
    }
  }

  private async findTemplate(
    resortId: string,
    channel: CommunicationChannel,
    code: string,
    locale: string,
  ) {
    const exact = await this.prisma.messageTemplate.findFirst({
      where: { resortId, channel, code, locale, active: true },
    });
    const template =
      exact ??
      (locale === "en"
        ? null
        : await this.prisma.messageTemplate.findFirst({
            where: { resortId, channel, code, locale: "en", active: true },
          }));
    if (template?.channel === "whatsapp" && template.approvalStatus !== "approved") {
      throw new ServiceUnavailableException("The WhatsApp template is not approved by Meta");
    }
    return template;
  }

  private recipientFor(
    channel: CommunicationChannel,
    email: string | null,
    phone: string | null,
  ): string {
    const recipient = channel === "email" ? email : phone;
    if (!recipient) throw new BadRequestException(`Guest has no ${channel} contact address`);
    if (channel === "email") return recipient;
    const normalized = recipient.trim().replace(/[\s().-]/g, "");
    if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
      throw new BadRequestException(`${channel} requires a guest phone number in E.164 format`);
    }
    return channel === "whatsapp" ? normalized.slice(1) : normalized;
  }

  private async hasMarketingConsent(
    resortId: string,
    guestId: string,
    channel: CommunicationChannel,
  ): Promise<boolean> {
    const consent = await this.prisma.guestCommunicationConsent.findFirst({
      where: { resortId, guestId, channel, purpose: "marketing" },
      orderBy: { createdAt: "desc" },
      select: { granted: true },
    });
    return consent?.granted === true;
  }

  private verifyTwilioSignature(
    signature: string | undefined,
    url: string,
    body: Record<string, unknown>,
    authToken: string,
  ) {
    if (!signature) throw new ForbiddenException("Twilio webhook signature is missing");
    const signedParameters = Object.keys(body)
      .sort()
      .map((key) => `${key}${String(body[key] ?? "")}`)
      .join("");
    const expected = createHmac("sha1", authToken).update(`${url}${signedParameters}`).digest();
    const actual = Buffer.from(signature, "base64");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new ForbiddenException("Twilio webhook signature is invalid");
    }
  }

  private async processMetaOptOut(body: unknown) {
    if (!body || typeof body !== "object") return;
    const root = body as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            metadata?: { phone_number_id?: string };
            messages?: Array<{ from?: string; text?: { body?: string } }>;
          };
        }>;
      }>;
    };
    const messages =
      root.entry?.flatMap(
        (entry) =>
          entry.changes?.flatMap((change) => {
            const value = change.value;
            return (value?.messages ?? []).map((message) => ({
              phoneNumberId: value?.metadata?.phone_number_id,
              from: message.from,
              text: message.text?.body,
            }));
          }) ?? [],
      ) ?? [];
    for (const message of messages) {
      const keyword = message.text?.trim().toUpperCase();
      if (
        !message.phoneNumberId ||
        !message.from ||
        !["STOP", "UNSUBSCRIBE"].includes(keyword ?? "")
      ) {
        continue;
      }
      const configs = await this.prisma.communicationConfig.findMany({
        where: { channel: "whatsapp", enabled: true },
      });
      for (const config of configs) {
        const credentials = JSON.parse(
          this.encryption.decryptCommunicationSecret(config.credentialsEncrypted),
        ) as Record<string, unknown>;
        if (credentials.phoneNumberId !== message.phoneNumberId) continue;
        const digits = message.from.replace(/[^\d]/g, "");
        const guest = await this.prisma.guest.findFirst({
          where: {
            resortId: config.resortId,
            deletedAt: null,
            status: "active",
            OR: [
              { phone: { in: [message.from, `+${digits}`, digits] } },
              { phoneNormalized: { in: [message.from, `+${digits}`, digits] } },
            ],
          },
          select: { id: true },
        });
        if (guest) {
          await this.setConsent(config.resortId, guest.id, "whatsapp", false, "meta_keyword", null);
        }
        break;
      }
    }
  }

  private templateValues(
    guest: {
      firstName: string;
      lastName: string;
      email?: string | null;
      phone?: string | null;
    },
    resort: { name: string; timezone?: string },
    booking: {
      reference: string;
      checkIn: Date;
      checkOut: Date;
      total: Prisma.Decimal;
      currency: string;
      paymentStatus: string;
    } | null,
    payment?: {
      amount: Prisma.Decimal;
      currency: string;
      providerReference: string;
      paymentMethod: string | null;
    },
  ): Record<string, string> {
    return {
      "guest.firstName": guest.firstName,
      "guest.lastName": guest.lastName,
      "guest.email": guest.email ?? "",
      "guest.phone": guest.phone ?? "",
      "resort.name": resort.name,
      "booking.reference": booking?.reference ?? "",
      "booking.checkIn": booking?.checkIn.toISOString().slice(0, 10) ?? "",
      "booking.checkOut": booking?.checkOut.toISOString().slice(0, 10) ?? "",
      "booking.total": booking ? booking.total.toString() : "",
      "booking.currency": booking?.currency ?? "",
      "booking.paymentStatus": booking?.paymentStatus ?? "",
      "payment.amount": payment?.amount.toString() ?? "",
      "payment.currency": payment?.currency ?? "",
      "payment.reference": payment?.providerReference ?? "",
      "payment.method": payment?.paymentMethod ?? "",
    };
  }

  private dateKey(date: Date, timezone: string): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  private shiftDateKey(value: string, days: number): string {
    const date = new Date(`${value}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  private assertChannelEntitlement(resortId: string, channel: CommunicationChannel) {
    return this.platform.assertModuleEntitled(
      resortId,
      channel === "whatsapp" ? "whatsapp" : "email_sms",
    );
  }

  private async audit(
    resortId: string,
    actorId: string | null,
    action: string,
    entityId: string,
    afterData: Record<string, unknown>,
  ) {
    await this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action,
        entityType: "communication",
        entityId,
        afterData: afterData as Prisma.InputJsonObject,
      },
    });
  }
}
