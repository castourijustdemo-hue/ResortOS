import { environmentValidation } from "./env.validation";

describe("guest request alert environment", () => {
  const required = {
    CORS_ORIGINS: "http://localhost:3000",
    DATABASE_URL: "postgresql://localhost/test",
    REDIS_URL: "redis://localhost:6379",
    SESSION_SECRET: "a-test-session-secret-with-more-than-thirty-two-characters",
  };

  it("accepts resort-keyed WhatsApp numbers in E.164 format", () => {
    const result = environmentValidation.validate({
      ...required,
      GUEST_REQUEST_ALERT_WHATSAPP_RECIPIENTS_JSON: '{"coastal-resort":["+15551234567"]}',
    });

    expect(result.error).toBeUndefined();
  });

  it("rejects malformed or non-E.164 WhatsApp recipients", () => {
    const result = environmentValidation.validate({
      ...required,
      GUEST_REQUEST_ALERT_WHATSAPP_RECIPIENTS_JSON: '{"coastal-resort":["5551234567"]}',
    });

    expect(result.error).toBeDefined();
  });
});
