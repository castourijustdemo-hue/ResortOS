import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import * as tls from "node:tls";
import nodemailer from "nodemailer";

export type CommunicationChannel = "email" | "sms" | "whatsapp";

const smtpCaCertificates =
  typeof tls.getCACertificates === "function"
    ? [
        ...new Set(
          (["default", "system", "extra"] as const).flatMap((type) => tls.getCACertificates(type)),
        ),
      ]
    : [...tls.rootCertificates];

export type ProviderMessage = {
  channel: CommunicationChannel;
  recipient: string;
  body: string;
  subject?: string | null;
  senderName?: string | null;
  senderAddress?: string | null;
  senderId?: string | null;
  credentials: Record<string, unknown>;
  whatsappTemplateName?: string | null;
  whatsappLocale?: string | null;
  whatsappParameters?: string[];
  unsubscribeUrl?: string | null;
  statusCallbackUrl?: string | null;
};

export type ProviderResult = {
  messageId: string | null;
  status: string;
};

function requiredCredential(credentials: Record<string, unknown>, name: string): string {
  const value = credentials[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new ServiceUnavailableException(`Communication provider is missing ${name}`);
  }
  return value.trim();
}

@Injectable()
export class CommunicationProviderClient {
  async send(message: ProviderMessage, provider: string): Promise<ProviderResult> {
    if (message.channel === "email" && provider === "smtp") return this.sendEmail(message);
    if (message.channel === "sms" && provider === "twilio") return this.sendSms(message);
    if (message.channel === "whatsapp" && provider === "meta") return this.sendWhatsApp(message);
    throw new ServiceUnavailableException(
      `Unsupported communication provider ${provider} for ${message.channel}`,
    );
  }

  private async sendEmail(message: ProviderMessage): Promise<ProviderResult> {
    const credentials = message.credentials;
    const host =
      typeof credentials.host === "string" && credentials.host.trim()
        ? credentials.host.trim()
        : process.env.SMTP_HOST;
    const portValue = credentials.port ?? process.env.SMTP_PORT ?? "587";
    const port = Number(portValue);
    const user =
      typeof credentials.user === "string" && credentials.user.trim()
        ? credentials.user.trim()
        : process.env.SMTP_USER;
    const password =
      typeof credentials.password === "string" && credentials.password
        ? credentials.password
        : process.env.SMTP_PASSWORD;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ServiceUnavailableException("A valid SMTP host and port are required");
    }
    if (Boolean(user) !== Boolean(password)) {
      throw new ServiceUnavailableException(
        "SMTP username and password must be configured together",
      );
    }

    const auth = user && password ? { user, pass: password } : undefined;
    const transport = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      tls: { ca: smtpCaCertificates },
      ...(auth ? { auth } : {}),
    });
    const sender = message.senderAddress ?? process.env.SMTP_FROM ?? user;
    if (!sender) throw new ServiceUnavailableException("An email sender address is required");
    try {
      const result = await transport.sendMail({
        from: message.senderName ? { name: message.senderName, address: sender } : sender,
        to: message.recipient,
        subject: message.subject ?? "",
        text: message.body,
        ...(message.unsubscribeUrl
          ? {
              headers: {
                "List-Unsubscribe": `<${message.unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }
          : {}),
      });
      const accepted = result.accepted.some(
        (address) =>
          (typeof address === "string" ? address : address.address).toLowerCase() ===
          message.recipient.toLowerCase(),
      );
      if (!accepted) throw new Error("SMTP did not accept the recipient");
      return { messageId: result.messageId || null, status: "accepted" };
    } finally {
      transport.close();
    }
  }

  private async sendSms(message: ProviderMessage): Promise<ProviderResult> {
    const accountSid = requiredCredential(message.credentials, "accountSid");
    const authToken = requiredCredential(message.credentials, "authToken");
    const messagingServiceSid =
      typeof message.credentials.messagingServiceSid === "string"
        ? message.credentials.messagingServiceSid
        : "";
    const sender = message.senderId ?? message.credentials.fromNumber;
    if (!messagingServiceSid && typeof sender !== "string") {
      throw new ServiceUnavailableException(
        "Twilio requires a Messaging Service SID or sender phone number",
      );
    }

    const form = new URLSearchParams({
      To: message.recipient,
      Body: message.body,
    });
    if (messagingServiceSid) form.set("MessagingServiceSid", messagingServiceSid);
    else form.set("From", String(sender));
    if (message.statusCallbackUrl) form.set("StatusCallback", message.statusCallbackUrl);

    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: AbortSignal.timeout(20_000),
      },
    );
    const result = (await response.json().catch(() => ({}))) as {
      sid?: string;
      status?: string;
      message?: string;
      code?: number;
    };
    if (!response.ok) {
      throw new Error(
        `Twilio SMS request failed (${response.status}${result.code ? `/${result.code}` : ""}): ${result.message ?? "provider error"}`,
      );
    }
    if (!result.sid || !result.status) {
      throw new Error("Twilio accepted an invalid message response");
    }
    if (result.status === "failed" || result.status === "undelivered") {
      throw new Error("Twilio did not accept the SMS for delivery");
    }
    return { messageId: result.sid, status: result.status };
  }

  private async sendWhatsApp(message: ProviderMessage): Promise<ProviderResult> {
    const accessToken = requiredCredential(message.credentials, "accessToken");
    const phoneNumberId = requiredCredential(message.credentials, "phoneNumberId");
    const graphApiVersion = requiredCredential(message.credentials, "graphApiVersion");
    if (!/^v\d+\.\d+$/.test(graphApiVersion)) {
      throw new ServiceUnavailableException("Meta Graph API version must use the vX.Y format");
    }
    if (!message.whatsappTemplateName || !message.whatsappLocale) {
      throw new ServiceUnavailableException("An approved WhatsApp template is required");
    }

    const response = await fetch(
      `https://graph.facebook.com/${graphApiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: message.recipient,
          type: "template",
          template: {
            name: message.whatsappTemplateName,
            language: { code: message.whatsappLocale },
            ...(message.whatsappParameters?.length
              ? {
                  components: [
                    {
                      type: "body",
                      parameters: message.whatsappParameters.map((text) => ({
                        type: "text",
                        text,
                      })),
                    },
                  ],
                }
              : {}),
          },
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const result = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string; message_status?: string }>;
      error?: { message?: string; code?: number };
    };
    if (!response.ok) {
      throw new Error(
        `Meta WhatsApp request failed (${response.status}${result.error?.code ? `/${result.error.code}` : ""}): ${result.error?.message ?? "provider error"}`,
      );
    }
    const messageId = result.messages?.[0]?.id;
    if (!messageId) throw new Error("Meta WhatsApp returned no message identifier");
    const status = result.messages?.[0]?.message_status ?? "accepted";
    if (status === "failed") throw new Error("Meta did not accept the WhatsApp message");
    return { messageId, status };
  }
}
