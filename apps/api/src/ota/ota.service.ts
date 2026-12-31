import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import { OtaConnectorRegistry } from "./ota-connector.registry";
import { BookingComClient, BookingComCredentials } from "./booking-com.client";

const CHANNEL_GUIDANCE: Record<
  string,
  { documentationUrl: string | null; onboarding: string[]; accessStatus: string }
> = {
  booking_com: {
    documentationUrl: "https://developers.booking.com/connectivity/docs/",
    onboarding: [
      "Apply to become a Booking.com Connectivity Partner.",
      "Complete Booking.com technical and partner onboarding before requesting credentials.",
      "Have the property owner request the ResortOS connection from the Booking.com Extranet.",
    ],
    accessStatus: "partner_approval_required",
  },
  agoda: {
    documentationUrl: "https://developer.agoda.com/supply/docs/how-to-become-a-partner",
    onboarding: [
      "Submit Agoda's new-partner questionnaire and wait for Agoda to review the request.",
      "Obtain the approved partner documentation and property authorization before connecting.",
    ],
    accessStatus: "partner_approval_required",
  },
  expedia: {
    documentationUrl: "https://developers.expediagroup.com/supply/lodging",
    onboarding: [
      "Contact Expedia Group Connectivity Hub or an eligible Connectivity Partner.",
      "Confirm supply connectivity eligibility and obtain approved partner documentation.",
      "Have the property owner authorize the connection in the relevant Expedia workflow.",
    ],
    accessStatus: "partner_approval_required",
  },
  airbnb: {
    documentationUrl: "https://www.airbnb.com/software-partners",
    onboarding: [
      "Confirm that the property and software qualify for Airbnb's software partner program.",
      "Apply through Airbnb's partner process and obtain approval before requesting credentials.",
    ],
    accessStatus: "partner_approval_required",
  },
  makemytrip: {
    documentationUrl: null,
    onboarding: [
      "Contact MakeMyTrip partner support to confirm software-connectivity eligibility.",
      "Obtain official API documentation, authorization and partner credentials before connecting.",
    ],
    accessStatus: "official_public_api_not_verified",
  },
  goibibo: {
    documentationUrl: null,
    onboarding: [
      "Contact Goibibo partner support to confirm software-connectivity eligibility.",
      "Obtain official API documentation, authorization and partner credentials before connecting.",
    ],
    accessStatus: "official_public_api_not_verified",
  },
};

const SYNC_TYPES = [
  "property_details",
  "room_types",
  "rate_plans",
  "reservations",
  "availability",
  "rates",
  "restrictions",
  "reconciliation",
] as const;

function requiredText(value: unknown, name: string, maximum = 200): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${name} is required and must be at most ${maximum} characters`);
  }
  return value.trim();
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("Request body must be an object");
  }
  return value as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function safeLimit(value?: string): number {
  if (value === undefined) return 50;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new BadRequestException("limit must be an integer from 1 to 100");
  }
  return parsed;
}

@Injectable()
export class OtaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connectors: OtaConnectorRegistry,
    private readonly encryption: SecretEncryptionService,
    private readonly bookingCom: BookingComClient,
  ) {}

  async listChannels() {
    const channels = await this.prisma.oTAChannel.findMany({
      where: { status: "active" },
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true },
    });
    return channels.map((channel) => {
      const guidance = CHANNEL_GUIDANCE[channel.code];
      return {
        ...channel,
        documentationUrl: guidance?.documentationUrl ?? null,
        accessStatus: guidance?.accessStatus ?? "partner_eligibility_unverified",
        onboarding: guidance?.onboarding ?? [
          "Confirm official API access and partner eligibility before connecting this channel.",
        ],
        liveConnectorRegistered: Boolean(this.connectors.get(channel.code)),
      };
    });
  }

  async listConnections(resortId: string) {
    const connections = await this.prisma.oTAConnection.findMany({
      where: { resortId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        name: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        channel: { select: { code: true, name: true } },
        properties: {
          where: { resortId, status: { not: "archived" } },
          select: {
            id: true,
            name: true,
            externalPropertyId: true,
            status: true,
            roomMappings: {
              where: { resortId },
              select: {
                id: true,
                externalRoomId: true,
                status: true,
                roomType: { select: { id: true, name: true, code: true } },
              },
            },
            rateMappings: {
              where: { resortId },
              select: {
                id: true,
                externalRatePlanId: true,
                status: true,
                ratePlan: { select: { id: true, name: true, code: true } },
              },
            },
          },
        },
        syncLogs: {
          where: { resortId },
          orderBy: { startedAt: "desc" },
          take: 5,
          select: {
            id: true,
            syncType: true,
            status: true,
            startedAt: true,
            completedAt: true,
            summary: true,
          },
        },
      },
    });
    return connections.map((connection) => ({
      ...connection,
      hasCredentials: ["credentials_configured", "test_verified"].includes(connection.status),
    }));
  }

  async configureConnectionCredentials(
    resortId: string,
    userId: string,
    connectionId: string,
    input: unknown,
  ) {
    const body = objectValue(input);
    const clientId = requiredText(body.clientId, "clientId", 200);
    const clientSecret = requiredText(body.clientSecret, "clientSecret", 1000);
    const environment = body.environment;
    if (environment !== "test" && environment !== "production") {
      throw new BadRequestException("environment must be test or production");
    }

    const connection = await this.requireConnection(resortId, connectionId);
    if (connection.channel.code !== "booking_com") {
      throw new BadRequestException(
        "Credential configuration is only supported for the verified Booking.com auth flow",
      );
    }
    if (connection.status === "cancelled") {
      throw new ConflictException("Cancelled OTA connection requests cannot be configured");
    }

    const credentials: BookingComCredentials = { clientId, clientSecret, environment };
    const credentialsEncrypted = this.encryption.encryptOtaSecret(JSON.stringify(credentials));
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.oTAConnection.update({
        where: { id: connectionId },
        data: { credentialsEncrypted, status: "credentials_configured" },
        select: { id: true, status: true, updatedAt: true },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: userId,
          action: "ota.credentials_configured",
          entityType: "ota_connection",
          entityId: connectionId,
          afterData: { channelCode: connection.channel.code, environment },
        },
      });
      return result;
    });

    return { ...updated, environment, hasCredentials: true };
  }

  async testBookingComConnection(
    resortId: string,
    userId: string,
    connectionId: string,
    propertyIdInput: unknown,
  ) {
    if (process.env.BOOKING_COM_TEST_CONNECTION_ENABLED !== "true") {
      throw new ServiceUnavailableException(
        "Set BOOKING_COM_TEST_CONNECTION_ENABLED=true to permit a read-only test-property check",
      );
    }
    const propertyId = requiredText(propertyIdInput, "propertyId", 80);
    const connection = await this.prisma.oTAConnection.findFirst({
      where: { id: connectionId, resortId, deletedAt: null },
      select: {
        id: true,
        status: true,
        credentialsEncrypted: true,
        channel: { select: { code: true, name: true } },
        properties: {
          where: { id: propertyId, resortId, status: { not: "archived" } },
          select: { id: true, externalPropertyId: true },
        },
      },
    });
    if (!connection) throw new NotFoundException("OTA connection not found");
    if (connection.channel.code !== "booking_com") {
      throw new BadRequestException("The read-only credential check is currently Booking.com only");
    }
    if (connection.status === "cancelled") {
      throw new ConflictException("Cancelled OTA connection requests cannot be tested");
    }
    if (!connection.credentialsEncrypted) {
      throw new ConflictException("Configure the Booking.com test credentials first");
    }
    const property = connection.properties[0];
    if (!property) {
      throw new NotFoundException("Test property reference not found for this resort connection");
    }

    let credentials: BookingComCredentials;
    try {
      const parsed: unknown = JSON.parse(
        this.encryption.decryptOtaSecret(connection.credentialsEncrypted),
      );
      if (
        !isRecord(parsed) ||
        typeof parsed.clientId !== "string" ||
        typeof parsed.clientSecret !== "string" ||
        parsed.environment !== "test"
      ) {
        throw new Error("Stored credential format is invalid");
      }
      credentials = {
        clientId: parsed.clientId,
        clientSecret: parsed.clientSecret,
        environment: parsed.environment,
      };
    } catch {
      throw new ServiceUnavailableException(
        "Booking.com credentials could not be decrypted; check OTA_CREDENTIALS_ENCRYPTION_KEY",
      );
    }

    const idempotencyKey = `connection-test:${randomUUID()}`;
    const syncLog = await this.prisma.oTASyncLog.create({
      data: {
        resortId,
        connectionId,
        syncType: "connection_test",
        status: "running",
        idempotencyKey,
        summary: { outcome: "started", externalPropertyId: property.externalPropertyId },
      },
      select: { id: true },
    });

    try {
      const result = await this.bookingCom.verifyTestProperty(
        credentials,
        property.externalPropertyId,
      );
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.oTAConnection.update({
          where: { id: connectionId },
          data: { status: "test_verified" },
        });
        await tx.oTASyncLog.update({
          where: { id: syncLog.id },
          data: {
            status: "succeeded",
            completedAt: new Date(),
            summary: {
              outcome: "verified",
              propertyId: result.propertyId,
              roomCount: result.roomCount,
            },
          },
        });
        await tx.auditLog.create({
          data: {
            resortId,
            actorUserId: userId,
            action: "ota.test_connection_verified",
            entityType: "ota_connection",
            entityId: connectionId,
            afterData: { channelCode: connection.channel.code, propertyId: result.propertyId },
          },
        });
        return { connectionId, status: "test_verified" };
      });
      return { ...updated, ...result };
    } catch (error) {
      await this.prisma.oTASyncLog.update({
        where: { id: syncLog.id },
        data: {
          status: "failed",
          completedAt: new Date(),
          summary: {
            outcome: "failed",
            message: error instanceof Error ? error.message.slice(0, 300) : "Provider test failed",
          },
        },
      });
      throw error;
    }
  }

  async createConnectionRequest(resortId: string, userId: string, input: unknown) {
    const body = objectValue(input);
    const channelCode = requiredText(body.channelCode, "channelCode", 80);
    const name = requiredText(body.name, "name", 120);
    const channel = await this.prisma.oTAChannel.findFirst({
      where: { code: channelCode, status: "active" },
      select: { id: true, code: true, name: true },
    });
    if (!channel || !CHANNEL_GUIDANCE[channel.code]) {
      throw new BadRequestException("Unsupported OTA channel");
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const connection = await tx.oTAConnection.create({
          data: {
            resortId,
            channelId: channel.id,
            name,
            status: "awaiting_partner_access",
            credentialsEncrypted: null,
          },
          select: {
            id: true,
            name: true,
            status: true,
            channel: { select: { code: true, name: true } },
            createdAt: true,
          },
        });
        await tx.auditLog.create({
          data: {
            resortId,
            actorUserId: userId,
            action: "ota.connection_requested",
            entityType: "ota_connection",
            entityId: connection.id,
            afterData: { channelCode: channel.code, name, status: connection.status },
          },
        });
        return connection;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("A connection with this name already exists for the channel");
      }
      throw error;
    }
  }

  async updateConnectionRequest(
    resortId: string,
    userId: string,
    connectionId: string,
    input: unknown,
  ) {
    const body = objectValue(input);
    const name = body.name === undefined ? undefined : requiredText(body.name, "name", 120);
    if (body.status !== undefined && body.status !== "cancelled") {
      throw new BadRequestException("Connection requests may only be cancelled");
    }
    if (name === undefined && body.status === undefined) {
      throw new BadRequestException("Provide a new name or cancel the connection request");
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.oTAConnection.findFirst({
        where: { id: connectionId, resortId, deletedAt: null },
        select: { id: true, name: true, status: true, channel: { select: { code: true } } },
      });
      if (!existing) throw new NotFoundException("OTA connection not found");
      if (
        ![
          "awaiting_partner_access",
          "credentials_configured",
          "test_verified",
          "cancelled",
        ].includes(existing.status)
      ) {
        throw new ConflictException("Live connection state cannot be changed in the foundation");
      }
      const updated = await tx.oTAConnection.update({
        where: { id: existing.id },
        data: {
          ...(name ? { name } : {}),
          ...(body.status === "cancelled"
            ? { status: "cancelled", credentialsEncrypted: null }
            : {}),
        },
        select: {
          id: true,
          name: true,
          status: true,
          channel: { select: { code: true, name: true } },
          updatedAt: true,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: userId,
          action:
            body.status === "cancelled"
              ? "ota.connection_request_cancelled"
              : "ota.connection_renamed",
          entityType: "ota_connection",
          entityId: existing.id,
          beforeData: { name: existing.name, status: existing.status },
          afterData: {
            name: updated.name,
            status: updated.status,
            channelCode: existing.channel.code,
          },
        },
      });
      return updated;
    });
  }

  async listMappingOptions(resortId: string, connectionId: string) {
    await this.requireConnection(resortId, connectionId);
    const [roomTypes, ratePlans] = await Promise.all([
      this.prisma.roomType.findMany({
        where: { resortId, deletedAt: null, status: "active" },
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true },
      }),
      this.prisma.ratePlan.findMany({
        where: { resortId, deletedAt: null, status: "active" },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          code: true,
          roomType: { select: { id: true, name: true, code: true } },
        },
      }),
    ]);
    return { roomTypes, ratePlans };
  }

  async createPropertyReference(
    resortId: string,
    userId: string,
    connectionId: string,
    input: unknown,
  ) {
    const body = objectValue(input);
    const externalPropertyId = requiredText(body.externalPropertyId, "externalPropertyId", 200);
    const name = requiredText(body.name, "name", 200);
    const connection = await this.requireConnection(resortId, connectionId);
    if (connection.status === "cancelled") {
      throw new ConflictException("Cancelled connection requests cannot be mapped");
    }
    return this.prisma.$transaction(async (tx) => {
      const property = await tx.oTAProperty.upsert({
        where: {
          resortId_connectionId_externalPropertyId: {
            resortId,
            connectionId,
            externalPropertyId,
          },
        },
        create: {
          resortId,
          connectionId,
          externalPropertyId,
          name,
          status: "unverified",
        },
        update: { name, status: "unverified" },
        select: { id: true, name: true, externalPropertyId: true, status: true },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: userId,
          action: "ota.property_reference_saved",
          entityType: "ota_property",
          entityId: property.id,
          afterData: { connectionId, externalPropertyId, status: property.status },
        },
      });
      return property;
    });
  }

  async createRoomMapping(resortId: string, userId: string, connectionId: string, input: unknown) {
    const body = objectValue(input);
    const propertyId = requiredText(body.propertyId, "propertyId", 80);
    const roomTypeId = requiredText(body.roomTypeId, "roomTypeId", 80);
    const externalRoomId = requiredText(body.externalRoomId, "externalRoomId", 200);
    await this.requireConnection(resortId, connectionId);
    return this.prisma.$transaction(async (tx) => {
      const [property, roomType] = await Promise.all([
        tx.oTAProperty.findFirst({
          where: { id: propertyId, resortId, connectionId, status: { not: "archived" } },
          select: { id: true },
        }),
        tx.roomType.findFirst({
          where: { id: roomTypeId, resortId, deletedAt: null, status: "active" },
          select: { id: true },
        }),
      ]);
      if (!property) throw new NotFoundException("OTA property reference not found");
      if (!roomType) throw new NotFoundException("Room type not found");
      const mapping = await tx.oTARoomMapping.upsert({
        where: {
          resortId_connectionId_propertyId_roomTypeId: {
            resortId,
            connectionId,
            propertyId,
            roomTypeId,
          },
        },
        create: {
          resortId,
          connectionId,
          propertyId,
          roomTypeId,
          externalRoomId,
          status: "unverified",
        },
        update: { externalRoomId, status: "unverified" },
        select: {
          id: true,
          propertyId: true,
          roomTypeId: true,
          externalRoomId: true,
          status: true,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: userId,
          action: "ota.room_mapping_saved",
          entityType: "ota_room_mapping",
          entityId: mapping.id,
          afterData: {
            connectionId,
            propertyId,
            roomTypeId,
            externalRoomId,
            status: mapping.status,
          },
        },
      });
      return mapping;
    });
  }

  async createRateMapping(resortId: string, userId: string, connectionId: string, input: unknown) {
    const body = objectValue(input);
    const propertyId = requiredText(body.propertyId, "propertyId", 80);
    const ratePlanId = requiredText(body.ratePlanId, "ratePlanId", 80);
    const externalRatePlanId = requiredText(body.externalRatePlanId, "externalRatePlanId", 200);
    await this.requireConnection(resortId, connectionId);
    return this.prisma.$transaction(async (tx) => {
      const [property, ratePlan] = await Promise.all([
        tx.oTAProperty.findFirst({
          where: { id: propertyId, resortId, connectionId, status: { not: "archived" } },
          select: { id: true },
        }),
        tx.ratePlan.findFirst({
          where: { id: ratePlanId, resortId, deletedAt: null, status: "active" },
          select: { id: true },
        }),
      ]);
      if (!property) throw new NotFoundException("OTA property reference not found");
      if (!ratePlan) throw new NotFoundException("Rate plan not found");
      const mapping = await tx.oTARateMapping.upsert({
        where: {
          resortId_connectionId_propertyId_ratePlanId: {
            resortId,
            connectionId,
            propertyId,
            ratePlanId,
          },
        },
        create: {
          resortId,
          connectionId,
          propertyId,
          ratePlanId,
          externalRatePlanId,
          status: "unverified",
        },
        update: { externalRatePlanId, status: "unverified" },
        select: {
          id: true,
          propertyId: true,
          ratePlanId: true,
          externalRatePlanId: true,
          status: true,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: userId,
          action: "ota.rate_mapping_saved",
          entityType: "ota_rate_mapping",
          entityId: mapping.id,
          afterData: {
            connectionId,
            propertyId,
            ratePlanId,
            externalRatePlanId,
            status: mapping.status,
          },
        },
      });
      return mapping;
    });
  }

  async deleteMapping(resortId: string, userId: string, kind: "room" | "rate", mappingId: string) {
    return this.prisma.$transaction(async (tx) => {
      const mapping =
        kind === "room"
          ? await tx.oTARoomMapping.findFirst({
              where: { id: mappingId, resortId },
              select: { id: true, connectionId: true },
            })
          : await tx.oTARateMapping.findFirst({
              where: { id: mappingId, resortId },
              select: { id: true, connectionId: true },
            });
      if (!mapping) throw new NotFoundException("OTA mapping not found");
      if (kind === "room") {
        await tx.oTARoomMapping.delete({ where: { id: mapping.id } });
      } else {
        await tx.oTARateMapping.delete({ where: { id: mapping.id } });
      }
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: userId,
          action: `ota.${kind}_mapping_deleted`,
          entityType: `ota_${kind}_mapping`,
          entityId: mapping.id,
          afterData: { connectionId: mapping.connectionId },
        },
      });
      return { deleted: true };
    });
  }

  async activity(resortId: string, connectionId: string, limitQuery?: string) {
    await this.requireConnection(resortId, connectionId);
    const take = safeLimit(limitQuery);
    const [syncLogs, errors, reservations, reconciliations] = await Promise.all([
      this.prisma.oTASyncLog.findMany({
        where: { resortId, connectionId },
        orderBy: { startedAt: "desc" },
        take,
        select: {
          id: true,
          syncType: true,
          status: true,
          startedAt: true,
          completedAt: true,
          summary: true,
        },
      }),
      this.prisma.oTAErrorQueue.findMany({
        where: { resortId, connectionId },
        orderBy: { createdAt: "desc" },
        take,
        select: {
          id: true,
          errorType: true,
          status: true,
          errorMessage: true,
          retryCount: true,
          nextRetryAt: true,
          createdAt: true,
        },
      }),
      this.prisma.oTAReservation.findMany({
        where: { resortId, connectionId },
        orderBy: { receivedAt: "desc" },
        take,
        select: {
          id: true,
          externalReservationId: true,
          status: true,
          currency: true,
          total: true,
          receivedAt: true,
          property: { select: { name: true } },
        },
      }),
      this.prisma.oTAReconciliation.findMany({
        where: { resortId, connectionId },
        orderBy: { createdAt: "desc" },
        take,
        select: {
          id: true,
          status: true,
          fromDate: true,
          toDate: true,
          expectedTotal: true,
          actualTotal: true,
          difference: true,
          currency: true,
          createdAt: true,
        },
      }),
    ]);
    return { syncLogs, errors, reservations, reconciliations };
  }

  async requestManualSync(
    resortId: string,
    connectionId: string,
    syncType: string,
    idempotencyKeyInput?: string,
  ): Promise<never> {
    if (!SYNC_TYPES.includes(syncType as (typeof SYNC_TYPES)[number])) {
      throw new BadRequestException("Unsupported OTA synchronization type");
    }
    const idempotencyKey = requiredText(idempotencyKeyInput, "Idempotency-Key", 200);
    const connection = await this.requireConnection(resortId, connectionId);
    if (connection.status === "cancelled") {
      throw new ConflictException("Cancelled OTA connection requests cannot be synchronized");
    }
    const channelCode = connection.channel.code;
    const connectorAvailable = Boolean(this.connectors.get(channelCode));
    const message = connectorAvailable
      ? "Connector is registered, but live synchronization has not been approved or enabled."
      : `No approved live connector is registered for ${connection.channel.name}. No external API request was made.`;

    const syncLog = await this.prisma.oTASyncLog.upsert({
      where: {
        resortId_connectionId_idempotencyKey: { resortId, connectionId, idempotencyKey },
      },
      create: {
        resortId,
        connectionId,
        syncType,
        status: "unavailable",
        idempotencyKey,
        completedAt: new Date(),
        summary: { outcome: "not_run", message, channelCode },
      },
      update: {},
    });
    if (syncLog.syncType !== syncType) {
      throw new ConflictException("Idempotency-Key was already used for a different sync type");
    }
    throw new ServiceUnavailableException(message);
  }

  private async requireConnection(resortId: string, connectionId: string) {
    const connection = await this.prisma.oTAConnection.findFirst({
      where: { id: connectionId, resortId, deletedAt: null },
      select: {
        id: true,
        status: true,
        channel: { select: { code: true, name: true } },
      },
    });
    if (!connection) throw new NotFoundException("OTA connection not found");
    return connection;
  }
}
