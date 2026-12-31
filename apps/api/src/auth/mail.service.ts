import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import nodemailer, { Transporter } from "nodemailer";

@Injectable()
export class MailService {
  private transporter(): Transporter {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT ?? "587");
    const user = process.env.SMTP_USER;
    const password = process.env.SMTP_PASSWORD;
    if (!host || !user || !password) {
      throw new ServiceUnavailableException(
        "SMTP configuration is required for authentication email",
      );
    }

    return nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass: password },
    });
  }

  async sendPasswordReset(email: string, token: string): Promise<void> {
    const from = process.env.SMTP_FROM ?? process.env.SMTP_USER;
    await this.transporter().sendMail({
      from,
      to: email,
      subject: "Castouri ResortOS password reset",
      text: `Use this password reset token: ${token}`,
    });
  }

  async sendEmailVerification(email: string, token: string): Promise<void> {
    const from = process.env.SMTP_FROM ?? process.env.SMTP_USER;
    await this.transporter().sendMail({
      from,
      to: email,
      subject: "Verify your Castouri ResortOS email",
      text: `Use this email verification token: ${token}`,
    });
  }

  async sendInvitation(email: string, token: string): Promise<void> {
    const from = process.env.SMTP_FROM ?? process.env.SMTP_USER;
    await this.transporter().sendMail({
      from,
      to: email,
      subject: "Invitation to Castouri ResortOS",
      text: `Use this invitation token: ${token}`,
    });
  }
}
