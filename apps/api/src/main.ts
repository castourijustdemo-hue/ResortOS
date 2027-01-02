import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { VersioningType } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { Logger, PinoLogger } from "nestjs-pino";
import { AppModule } from "./app.module";
import { HttpExceptionFilter } from "./common/errors/http-exception.filter";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  const config = app.get(ConfigService);
  const logger = app.get(Logger);
  const pinoLogger = await app.resolve(PinoLogger);
  const prefix = config.getOrThrow<string>("API_PREFIX");

  app.useLogger(logger);
  app.setGlobalPrefix(prefix);
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: "1",
  });
  app.enableCors({
    origin: config
      .getOrThrow<string>("CORS_ORIGINS")
      .split(",")
      .map((origin) => origin.trim()),
    credentials: true,
    exposedHeaders: ["X-CSRF-Token"],
  });
  app.useGlobalFilters(new HttpExceptionFilter(pinoLogger));

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Castouri ResortOS API")
    .setDescription(
      "Tenant-scoped ResortOS APIs for authentication, operations, bookings, payments and guest communications.",
    )
    .setVersion("1.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(`${prefix}/docs`, app, document);

  const port = config.getOrThrow<number>("PORT");
  await app.listen(port);
  logger.log(`API listening on port ${port}`);
}

void bootstrap();
