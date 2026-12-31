import { ServiceUnavailableException } from "@nestjs/common";
import { SecretEncryptionService } from "./secret-encryption.service";

describe("SecretEncryptionService OTA credentials", () => {
  const service = new SecretEncryptionService();

  it("encrypts and decrypts credentials with the dedicated OTA key", () => {
    const previous = process.env.OTA_CREDENTIALS_ENCRYPTION_KEY;
    process.env.OTA_CREDENTIALS_ENCRYPTION_KEY = "test-key-with-at-least-thirty-two-characters";

    try {
      const encrypted = service.encryptOtaSecret("test-client-secret");

      expect(encrypted).not.toContain("test-client-secret");
      expect(service.decryptOtaSecret(encrypted)).toBe("test-client-secret");
    } finally {
      if (previous === undefined) delete process.env.OTA_CREDENTIALS_ENCRYPTION_KEY;
      else process.env.OTA_CREDENTIALS_ENCRYPTION_KEY = previous;
    }
  });

  it("fails closed when the OTA encryption key is missing", () => {
    const previous = process.env.OTA_CREDENTIALS_ENCRYPTION_KEY;
    delete process.env.OTA_CREDENTIALS_ENCRYPTION_KEY;

    try {
      expect(() => service.encryptOtaSecret("test-client-secret")).toThrow(
        ServiceUnavailableException,
      );
    } finally {
      if (previous === undefined) delete process.env.OTA_CREDENTIALS_ENCRYPTION_KEY;
      else process.env.OTA_CREDENTIALS_ENCRYPTION_KEY = previous;
    }
  });

  it("encrypts AI provider keys with a separate key", () => {
    const previous = process.env.AI_CREDENTIALS_ENCRYPTION_KEY;
    process.env.AI_CREDENTIALS_ENCRYPTION_KEY = "test-ai-key-with-at-least-thirty-two-characters";

    try {
      const encrypted = service.encryptAiSecret("provider-api-key");
      expect(encrypted).not.toContain("provider-api-key");
      expect(service.decryptAiSecret(encrypted)).toBe("provider-api-key");
    } finally {
      if (previous === undefined) delete process.env.AI_CREDENTIALS_ENCRYPTION_KEY;
      else process.env.AI_CREDENTIALS_ENCRYPTION_KEY = previous;
    }
  });
});
