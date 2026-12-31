import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { Injectable, ServiceUnavailableException } from "@nestjs/common";

@Injectable()
export class SecretEncryptionService {
  encrypt(value: string): string {
    return this.encryptWithKey(value, "MFA_ENCRYPTION_KEY");
  }

  decrypt(value: string): string {
    return this.decryptWithKey(value, "MFA_ENCRYPTION_KEY");
  }

  encryptPaymentSecret(value: string): string {
    return this.encryptWithKey(value, "PAYMENT_ENCRYPTION_KEY");
  }

  decryptPaymentSecret(value: string): string {
    return this.decryptWithKey(value, "PAYMENT_ENCRYPTION_KEY");
  }

  encryptCommunicationSecret(value: string): string {
    return this.encryptWithKey(value, "COMMUNICATION_ENCRYPTION_KEY");
  }

  decryptCommunicationSecret(value: string): string {
    return this.decryptWithKey(value, "COMMUNICATION_ENCRYPTION_KEY");
  }

  encryptOtaSecret(value: string): string {
    return this.encryptWithKey(value, "OTA_CREDENTIALS_ENCRYPTION_KEY");
  }

  decryptOtaSecret(value: string): string {
    return this.decryptWithKey(value, "OTA_CREDENTIALS_ENCRYPTION_KEY");
  }

  encryptAiSecret(value: string): string {
    return this.encryptWithKey(value, "AI_CREDENTIALS_ENCRYPTION_KEY");
  }

  decryptAiSecret(value: string): string {
    return this.decryptWithKey(value, "AI_CREDENTIALS_ENCRYPTION_KEY");
  }

  private encryptWithKey(value: string, keyName: string): string {
    const key = this.key(keyName);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
  }

  private decryptWithKey(value: string, keyName: string): string {
    const key = this.key(keyName);
    const [ivText, tagText, encryptedText] = value.split(".");
    if (!ivText || !tagText || !encryptedText) {
      throw new ServiceUnavailableException("Invalid encrypted secret");
    }

    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64"));
    decipher.setAuthTag(Buffer.from(tagText, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedText, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }

  private key(keyName: string): Buffer {
    const secret = process.env[keyName];
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException(`${keyName} must contain at least 32 characters`);
    }
    if (
      keyName === "PAYMENT_ENCRYPTION_KEY" ||
      keyName === "COMMUNICATION_ENCRYPTION_KEY" ||
      keyName === "OTA_CREDENTIALS_ENCRYPTION_KEY" ||
      keyName === "AI_CREDENTIALS_ENCRYPTION_KEY"
    ) {
      return createHash("sha256").update(secret, "utf8").digest();
    }
    return Buffer.from(secret.slice(0, 32), "utf8");
  }
}
