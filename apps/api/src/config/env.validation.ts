import * as Joi from "joi";

export const environmentValidation = Joi.object({
  NODE_ENV: Joi.string()
    .valid("development", "test", "staging", "production")
    .default("development"),
  PORT: Joi.number().port().default(3001),
  API_PREFIX: Joi.string().default("api"),
  LOG_LEVEL: Joi.string().valid("fatal", "error", "warn", "info", "debug", "trace").default("info"),
  CORS_ORIGINS: Joi.string().required(),
  DATABASE_URL: Joi.string().required(),
  REDIS_URL: Joi.string().required(),
  SESSION_SECRET: Joi.string().min(32).required(),
  SMTP_HOST: Joi.string().hostname().allow("").optional(),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_USER: Joi.string().allow("").optional(),
  SMTP_PASSWORD: Joi.string().allow("").optional(),
  SMTP_FROM: Joi.string().email().allow("").optional(),
  MFA_ENCRYPTION_KEY: Joi.string().min(32).allow("").optional(),
  PAYMENT_ENCRYPTION_KEY: Joi.string().min(32).allow("").optional(),
  COMMUNICATION_ENCRYPTION_KEY: Joi.string().min(32).allow("").optional(),
  OTA_CREDENTIALS_ENCRYPTION_KEY: Joi.string().min(32).allow("").optional(),
  AI_CREDENTIALS_ENCRYPTION_KEY: Joi.string().min(32).allow("").optional(),
  BOOKING_COM_TEST_CONNECTION_ENABLED: Joi.boolean().default(false),
  COMMUNICATION_PUBLIC_API_URL: Joi.string().uri().allow("").optional(),
  GUEST_PORTAL_BASE_URL: Joi.string()
    .uri()
    .when("NODE_ENV", {
      is: "production",
      then: Joi.required(),
      otherwise: Joi.string().uri().default("http://localhost:3003"),
    }),
  GUEST_REQUEST_ALERTS_ENABLED: Joi.boolean().default(false),
  GUEST_REQUEST_ALERT_EMAIL_ENABLED: Joi.boolean().default(true),
  GUEST_REQUEST_ALERT_WHATSAPP_ENABLED: Joi.boolean().default(false),
  GUEST_REQUEST_ALERT_WHATSAPP_RECIPIENTS_JSON: Joi.string()
    .custom((value, helpers) => {
      try {
        const recipients: unknown = JSON.parse(value);
        if (!recipients || typeof recipients !== "object" || Array.isArray(recipients)) {
          return helpers.error("any.invalid");
        }
        for (const [slug, numbers] of Object.entries(recipients)) {
          if (
            !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
            !Array.isArray(numbers) ||
            numbers.some(
              (number) => typeof number !== "string" || !/^\+[1-9]\d{7,14}$/.test(number),
            )
          ) {
            return helpers.error("any.invalid");
          }
        }
        return value;
      } catch {
        return helpers.error("any.invalid");
      }
    })
    .default("{}"),
  GUEST_REQUEST_ALERT_WHATSAPP_TEMPLATE_CODE: Joi.string()
    .pattern(/^[a-zA-Z0-9_-]{1,100}$/)
    .default("guest_service_request_alert"),
  GUEST_REQUEST_ALERT_WHATSAPP_LOCALE: Joi.string()
    .pattern(/^[a-zA-Z]{2,3}(?:_[A-Z]{2})?$/)
    .default("en_US"),
  META_APP_SECRET: Joi.string().allow("").optional(),
  META_WEBHOOK_VERIFY_TOKEN: Joi.string().allow("").optional(),
  S3_ENDPOINT: Joi.string().uri().allow("").optional(),
  S3_BUCKET: Joi.string().allow("").optional(),
  S3_ACCESS_KEY_ID: Joi.string().allow("").optional(),
  S3_SECRET_ACCESS_KEY: Joi.string().allow("").optional(),
  S3_REGION: Joi.string().allow("").optional(),
  S3_PUBLIC_BASE_URL: Joi.string().uri().allow("").optional(),
});
