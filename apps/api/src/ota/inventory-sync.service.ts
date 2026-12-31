import {
  BadGatewayException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import { PrismaService } from "../common/database/prisma.service";
import { OtaConnector, OtaConnectorContext } from "./ota-connector";
import { OtaConnectorRegistry } from "./ota-connector.registry";

type OutboxEvent = {
  id: string;
  resortId: string;
  connectionId: string;
  eventKey: string;
  eventType: string;
  source: string;
  payload: Prisma.JsonValue;
  attemptCount: number;
};

type InventoryDay = {
  roomTypeId: string;
  date: string;
  availableCount: number;
  closed: boolean;
};

const MAX_ATTEMPTS = 8;
const CLAIM_LIMIT = 25;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function dateText(value: unknown): string | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const text = value instanceof Date ? value.toISOString() : value;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  if (!match) return null;
  const parsed = new Date(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === match[1]
    ? match[1]
    : null;
}

function dateRange(start: string, end: string): string[] {
  const first = new Date(`${start}T00:00:00.000Z`);
  const last = new Date(`${end}T00:00:00.000Z`);
  const dates: string[] = [];
  for (const cursor = first; cursor < last; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10));
    if (dates.length > 366)
      throw new BadGatewayException("Inventory event date range is too large");
  }
  return dates;
}

@Injectable()
export class InventorySyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connectors: OtaConnectorRegistry,
    private readonly encryption: SecretEncryptionService,
  ) {}

  async processPendingOutbox(): Promise<number> {
    const claimed = await this.prisma.$queryRaw<OutboxEvent[]>`
      WITH candidate_connections AS (
        SELECT connections."id"
        FROM "ota_connections" AS connections
        WHERE EXISTS (
            SELECT 1
            FROM "inventory_sync_outbox" AS eligible
            WHERE eligible."connection_id" = connections."id"
              AND (
                (
                  eligible."status" IN ('pending', 'retry_wait')
                  AND eligible."next_attempt_at" <= CURRENT_TIMESTAMP
                  AND NOT EXISTS (
                    SELECT 1
                    FROM "inventory_sync_outbox" AS processing
                    WHERE processing."connection_id" = connections."id"
                      AND processing."status" = 'processing'
                  )
                )
                OR (
                  eligible."status" = 'processing'
                  AND eligible."updated_at" < CURRENT_TIMESTAMP - INTERVAL '2 minutes'
                )
              )
          )
          AND NOT EXISTS (
            SELECT 1
            FROM "inventory_sync_outbox" AS active
            WHERE active."connection_id" = connections."id"
              AND active."status" = 'processing'
              AND active."updated_at" >= CURRENT_TIMESTAMP - INTERVAL '2 minutes'
          )
        ORDER BY connections."id"
        FOR UPDATE SKIP LOCKED
        LIMIT ${CLAIM_LIMIT}
      ), candidates AS (
        SELECT outbox."id"
        FROM "inventory_sync_outbox" AS outbox
        JOIN candidate_connections
          ON candidate_connections."id" = outbox."connection_id"
        WHERE (
          (
            outbox."status" IN ('pending', 'retry_wait')
            AND outbox."next_attempt_at" <= CURRENT_TIMESTAMP
            AND NOT EXISTS (
              SELECT 1
              FROM "inventory_sync_outbox" AS processing
              WHERE processing."connection_id" = outbox."connection_id"
                AND processing."status" = 'processing'
            )
          )
          OR (
            outbox."status" = 'processing'
            AND outbox."updated_at" < CURRENT_TIMESTAMP - INTERVAL '2 minutes'
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "inventory_sync_outbox" AS earlier
          WHERE earlier."connection_id" = outbox."connection_id"
            AND (
              (
                earlier."status" IN ('pending', 'retry_wait')
                AND earlier."next_attempt_at" <= CURRENT_TIMESTAMP
                AND NOT EXISTS (
                  SELECT 1
                  FROM "inventory_sync_outbox" AS processing
                  WHERE processing."connection_id" = outbox."connection_id"
                    AND processing."status" = 'processing'
                )
              )
              OR (
                earlier."status" = 'processing'
                AND earlier."updated_at" < CURRENT_TIMESTAMP - INTERVAL '2 minutes'
              )
            )
            AND (
              earlier."created_at" < outbox."created_at"
              OR (
                earlier."created_at" = outbox."created_at"
                AND earlier."id" < outbox."id"
              )
            )
        )
        ORDER BY outbox."created_at", outbox."id"
        FOR UPDATE OF outbox SKIP LOCKED
      )
      UPDATE "inventory_sync_outbox" AS outbox
      SET "status" = 'processing',
          "attempt_count" = outbox."attempt_count" + 1,
          "updated_at" = CURRENT_TIMESTAMP
      FROM candidates
      WHERE outbox."id" = candidates."id"
      RETURNING
        outbox."id",
        outbox."resort_id" AS "resortId",
        outbox."connection_id" AS "connectionId",
        outbox."event_key" AS "eventKey",
        outbox."event_type" AS "eventType",
        outbox."source",
        outbox."payload",
        outbox."attempt_count" AS "attemptCount"
    `;

    for (const event of claimed) await this.processEvent(event);
    return claimed.length;
  }

  async dashboard(resortId: string) {
    const [connections, outboxCounts, inventory, errors, reconciliations] = await Promise.all([
      this.prisma.oTAConnection.findMany({
        where: { resortId, deletedAt: null },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          name: true,
          status: true,
          channel: { select: { code: true, name: true } },
          syncLogs: {
            where: { resortId },
            orderBy: { startedAt: "desc" },
            take: 1,
            select: { status: true, startedAt: true, completedAt: true, summary: true },
          },
        },
      }),
      this.prisma.inventorySyncOutbox.groupBy({
        by: ["connectionId", "status"],
        where: { resortId },
        _count: { _all: true },
      }),
      this.prisma.roomInventory.findMany({
        where: {
          resortId,
          date: {
            gte: new Date(new Date().toISOString().slice(0, 10)),
            lte: new Date(Date.now() + 30 * 86_400_000),
          },
        },
        orderBy: [{ roomTypeId: "asc" }, { date: "asc" }],
        select: {
          roomTypeId: true,
          date: true,
          totalCount: true,
          availableCount: true,
          soldCount: true,
          blockedCount: true,
          status: true,
          roomType: { select: { name: true } },
        },
      }),
      this.prisma.oTAErrorQueue.findMany({
        where: { resortId, status: { in: ["pending", "blocked"] } },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          connectionId: true,
          errorType: true,
          status: true,
          errorMessage: true,
          createdAt: true,
          payload: true,
        },
      }),
      this.prisma.oTAReconciliation.findMany({
        where: { resortId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          connectionId: true,
          status: true,
          fromDate: true,
          toDate: true,
          summary: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      updateGuarantee:
        "Queued updates are best-effort; delivery timing depends on an approved provider connector.",
      centralInventory: inventory.map((row) => ({
        roomTypeId: row.roomTypeId,
        roomTypeName: row.roomType.name,
        date: dateText(row.date),
        total: row.totalCount,
        available: row.status === "open" ? row.availableCount : 0,
        sold: row.soldCount,
        blocked: row.blockedCount,
        status: row.status,
      })),
      channels: connections.map((connection) => {
        const counts = outboxCounts
          .filter((item) => item.connectionId === connection.id)
          .reduce<Record<string, number>>((result, item) => {
            result[item.status] = item._count._all;
            return result;
          }, {});
        return {
          id: connection.id,
          name: connection.name,
          channel: connection.channel,
          connectionStatus: connection.status,
          availabilityStatus: "unknown",
          lastSync: connection.syncLogs[0] ?? null,
          pendingUpdates:
            (counts.pending ?? 0) + (counts.retry_wait ?? 0) + (counts.processing ?? 0),
          failedUpdates: (counts.failed ?? 0) + (counts.blocked ?? 0),
          successfulUpdates: counts.succeeded ?? 0,
          connectorAvailable: Boolean(this.connectors.get(connection.channel.code)),
        };
      }),
      alerts: errors,
      conflicts: errors.filter((error) => error.errorType.includes("conflict")),
      reconciliations,
    };
  }

  private async processEvent(event: OutboxEvent): Promise<void> {
    const connection = await this.prisma.oTAConnection.findFirst({
      where: {
        id: event.connectionId,
        resortId: event.resortId,
        status: "active",
        deletedAt: null,
      },
      select: {
        id: true,
        resortId: true,
        credentialsEncrypted: true,
        channel: { select: { code: true, name: true } },
      },
    });
    if (!connection) {
      await this.blockEvent(event, "OTA connection is no longer active");
      return;
    }

    const connector = this.connectors.get(connection.channel.code);
    if (!connector) {
      await this.blockEvent(
        event,
        `No live connector is registered for ${connection.channel.name}; no provider request was made`,
      );
      return;
    }
    if (!connection.credentialsEncrypted) {
      await this.blockEvent(event, "Provider credentials are not configured for this connection");
      return;
    }

    const log = await this.prisma.oTASyncLog.create({
      data: {
        resortId: event.resortId,
        connectionId: event.connectionId,
        syncType: event.eventType,
        status: "running",
        idempotencyKey: `outbox:${event.id}:${event.attemptCount}`,
        summary: { outboxEventId: event.id, source: event.source },
      },
      select: { id: true },
    });

    try {
      const credentials = this.readCredentials(connection.credentialsEncrypted);
      const context: OtaConnectorContext = {
        resortId: event.resortId,
        connectionId: event.connectionId,
        externalPropertyId: "",
        credentials,
        idempotencyKey: event.eventKey,
      };
      const result = await this.dispatch(connector, context, event);
      if (result.rejected > 0) {
        throw new BadGatewayException(`Provider rejected ${result.rejected} inventory update(s)`);
      }
      await this.prisma.$transaction([
        this.prisma.inventorySyncOutbox.update({
          where: { id: event.id },
          data: { status: "succeeded", processedAt: new Date(), lastError: null },
        }),
        this.prisma.oTASyncLog.update({
          where: { id: log.id },
          data: {
            status: "succeeded",
            completedAt: new Date(),
            summary: {
              outboxEventId: event.id,
              accepted: result.accepted,
              rejected: result.rejected,
              externalReference: result.externalReference ?? null,
            },
          },
        }),
      ]);
    } catch (error) {
      await this.recordFailure(event, log.id, connector, error);
    }
  }

  private readCredentials(encrypted: string): Record<string, unknown> {
    let value: unknown;
    try {
      value = JSON.parse(this.encryption.decryptOtaSecret(encrypted));
    } catch {
      throw new ServiceUnavailableException(
        "OTA credentials could not be decrypted; check OTA_CREDENTIALS_ENCRYPTION_KEY",
      );
    }
    if (!isRecord(value)) {
      throw new ServiceUnavailableException("Stored OTA credentials have an invalid format");
    }
    return value;
  }

  private async dispatch(
    connector: OtaConnector,
    context: OtaConnectorContext,
    event: OutboxEvent,
  ) {
    if (event.eventType === "rate.changed") {
      throw new ServiceUnavailableException(
        "Rate sync is blocked until the provider pricing model and rate mapping are verified",
      );
    }
    if (
      ![
        "inventory.changed",
        "booking.changed",
        "booking_item.changed",
        "inventory.capacity_changed",
      ].includes(event.eventType)
    ) {
      throw new ServiceUnavailableException(`Unsupported inventory event type: ${event.eventType}`);
    }

    const days = await this.currentInventoryDays(event);
    if (!days.length) {
      throw new NotFoundException("No central inventory dates remain for this event");
    }
    const mappings = await this.prisma.oTARoomMapping.findMany({
      where: {
        resortId: event.resortId,
        connectionId: event.connectionId,
        status: "active",
        roomTypeId: { in: [...new Set(days.map((day) => day.roomTypeId))] },
        property: { resortId: event.resortId, status: { not: "archived" } },
      },
      select: {
        roomTypeId: true,
        externalRoomId: true,
        property: { select: { externalPropertyId: true } },
      },
    });
    if (!mappings.length)
      throw new NotFoundException("No active room mappings exist for this event");

    const acceptedResults = [];
    for (const mapping of mappings) {
      const relevantDays = days.filter((day) => day.roomTypeId === mapping.roomTypeId);
      if (!relevantDays.length) continue;
      const propertyContext = {
        ...context,
        externalPropertyId: mapping.property.externalPropertyId,
      };
      const availability = await connector.pushAvailability(
        propertyContext,
        relevantDays.map((day) => ({
          externalRoomId: mapping.externalRoomId,
          date: day.date,
          availableCount: day.availableCount,
        })),
      );
      acceptedResults.push(availability);

      const payload = record(event.payload);
      const newData = record(payload.data);
      const oldData = record(payload.oldData);
      const statusChanged =
        payload.table === "room_inventory" &&
        (payload.operation === "INSERT" ||
          payload.operation === "DELETE" ||
          newData.status !== oldData.status);
      if (statusChanged) {
        const closed = newData.status === "closed";
        const restrictions = await connector.pushRestrictions(
          propertyContext,
          relevantDays.map((day) => ({
            externalRoomId: mapping.externalRoomId,
            date: day.date,
            closed,
          })),
        );
        acceptedResults.push(restrictions);
      }
    }

    return {
      accepted: acceptedResults.reduce((sum, result) => sum + result.accepted, 0),
      rejected: acceptedResults.reduce((sum, result) => sum + result.rejected, 0),
      completedAt: new Date().toISOString(),
      externalReference: acceptedResults
        .map((result) => result.externalReference)
        .filter((value): value is string => Boolean(value))
        .join(", "),
    };
  }

  private async currentInventoryDays(event: OutboxEvent): Promise<InventoryDay[]> {
    const payload = record(event.payload);
    const data = record(payload.data);
    const table = payload.table;
    const roomDateKeys = new Map<string, { roomTypeId: string; date: string }>();

    const addRange = (roomTypeId: unknown, from: unknown, to: unknown) => {
      if (typeof roomTypeId !== "string") return;
      const start = dateText(from);
      const end = dateText(to);
      if (!start || !end || end <= start) return;
      for (const date of dateRange(start, end)) {
        roomDateKeys.set(`${roomTypeId}:${date}`, { roomTypeId, date });
      }
    };

    if (table === "room_inventory") {
      const date = dateText(data.date);
      if (typeof data.room_type_id === "string" && date) {
        roomDateKeys.set(`${data.room_type_id}:${date}`, {
          roomTypeId: data.room_type_id,
          date,
        });
      }
    } else if (table === "booking_items") {
      addRange(data.room_type_id, data.check_in, data.check_out);
    } else if (table === "bookings" && typeof data.id === "string") {
      const items = await this.prisma.bookingItem.findMany({
        where: { resortId: event.resortId, bookingId: data.id },
        select: { roomTypeId: true, checkIn: true, checkOut: true },
      });
      for (const item of items) addRange(item.roomTypeId, item.checkIn, item.checkOut);
    } else if (table === "rooms" && typeof data.room_type_id === "string") {
      await this.addExistingInventoryDates(event.resortId, data.room_type_id, roomDateKeys);
    } else if (table === "room_types" && typeof data.id === "string") {
      await this.addExistingInventoryDates(event.resortId, data.id, roomDateKeys);
    } else {
      throw new ServiceUnavailableException("This event does not describe inventory dates");
    }

    const result: InventoryDay[] = [];
    for (const { roomTypeId, date } of roomDateKeys.values()) {
      const current = await this.prisma.$transaction(
        async (tx) => {
          const inventory = await tx.roomInventory.findUnique({
            where: {
              resortId_roomTypeId_date: {
                resortId: event.resortId,
                roomTypeId,
                date: new Date(`${date}T00:00:00.000Z`),
              },
            },
          });
          const [physicalCount, sold, holds] = await Promise.all([
            tx.room.count({
              where: {
                resortId: event.resortId,
                roomTypeId,
                status: { notIn: ["inactive", "maintenance", "out_of_order"] },
                archivedAt: null,
                deletedAt: null,
              },
            }),
            tx.bookingItem.aggregate({
              where: {
                resortId: event.resortId,
                roomTypeId,
                status: "active",
                checkIn: { lte: new Date(`${date}T00:00:00.000Z`) },
                checkOut: { gt: new Date(`${date}T00:00:00.000Z`) },
                booking: {
                  resortId: event.resortId,
                  deletedAt: null,
                  status: { notIn: ["cancelled", "no_show"] },
                },
              },
              _sum: { quantity: true },
            }),
            tx.inventoryHoldDay.aggregate({
              where: {
                resortId: event.resortId,
                roomTypeId,
                date: new Date(`${date}T00:00:00.000Z`),
                hold: { status: "active", expiresAt: { gt: new Date() } },
              },
              _sum: { quantity: true },
            }),
          ]);
          const capacity = Math.min(inventory?.totalCount ?? physicalCount, physicalCount);
          const availableCount = Math.max(
            0,
            capacity -
              (inventory?.blockedCount ?? 0) -
              (sold._sum.quantity ?? 0) -
              (holds._sum.quantity ?? 0),
          );
          return {
            availableCount: (inventory?.status ?? "open") === "open" ? availableCount : 0,
            closed: inventory?.status === "closed",
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      if (!current) continue;
      result.push({ roomTypeId, date, ...current });
    }
    return result;
  }

  private async addExistingInventoryDates(
    resortId: string,
    roomTypeId: string,
    dates: Map<string, { roomTypeId: string; date: string }>,
  ) {
    const inventories = await this.prisma.roomInventory.findMany({
      where: {
        resortId,
        roomTypeId,
        date: { gte: new Date(), lte: new Date(Date.now() + 366 * 86_400_000) },
      },
      select: { date: true },
    });
    for (const inventory of inventories) {
      const date = dateText(inventory.date);
      if (date) dates.set(`${roomTypeId}:${date}`, { roomTypeId, date });
    }
  }

  private async blockEvent(event: OutboxEvent, message: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.inventorySyncOutbox.update({
        where: { id: event.id },
        data: { status: "blocked", lastError: message, processedAt: new Date() },
      });
      await tx.oTASyncLog.create({
        data: {
          resortId: event.resortId,
          connectionId: event.connectionId,
          syncType: event.eventType,
          status: "unavailable",
          idempotencyKey: `outbox:${event.id}:${event.attemptCount}:blocked`,
          completedAt: new Date(),
          summary: { outboxEventId: event.id, outcome: "blocked", message },
        },
      });
      await tx.oTAErrorQueue.create({
        data: {
          resortId: event.resortId,
          connectionId: event.connectionId,
          errorType: "inventory_sync_blocked",
          status: "blocked",
          payload: { outboxEventId: event.id },
          errorMessage: message,
        },
      });
    });
  }

  private async recordFailure(
    event: OutboxEvent,
    syncLogId: string,
    connector: OtaConnector,
    error: unknown,
  ) {
    const normalized = connector.handleApiError(error);
    const retry = normalized.retryable && event.attemptCount < MAX_ATTEMPTS;
    const nextAttemptAt = retry
      ? new Date(Date.now() + Math.min(15 * 60_000, 2_000 * 2 ** (event.attemptCount - 1)))
      : null;
    const status = retry ? "retry_wait" : "failed";
    await this.prisma.$transaction(async (tx) => {
      await tx.inventorySyncOutbox.update({
        where: { id: event.id },
        data: {
          status,
          nextAttemptAt: nextAttemptAt ?? new Date(),
          lastError: normalized.message.slice(0, 1000),
          processedAt: retry ? null : new Date(),
        },
      });
      await tx.oTASyncLog.update({
        where: { id: syncLogId },
        data: {
          status,
          completedAt: new Date(),
          summary: {
            outboxEventId: event.id,
            errorCode: normalized.code,
            message: normalized.message.slice(0, 500),
            retryAt: nextAttemptAt?.toISOString() ?? null,
          },
        },
      });
      if (!retry) {
        await tx.oTAErrorQueue.create({
          data: {
            resortId: event.resortId,
            connectionId: event.connectionId,
            errorType: "inventory_sync_failed",
            status: "pending",
            retryCount: event.attemptCount,
            payload: { outboxEventId: event.id, eventType: event.eventType },
            errorMessage: normalized.message.slice(0, 1000),
          },
        });
      }
    });
  }
}
