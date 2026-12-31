import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Prisma } from "@prisma/client";
import { Queue } from "bullmq";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { PrismaService } from "../common/database/prisma.service";
import { AUTOMATION_QUEUE } from "../common/queue/queue.module";
import { CommunicationsService } from "../communications/communications.service";

export const AUTOMATION_TRIGGERS = [
  "new_booking",
  "booking_confirmed",
  "payment_received",
  "payment_failed",
  "booking_cancelled",
  "booking_modified",
  "new_enquiry",
  "guest_check_in",
  "guest_check_out",
  "service_request_created",
  "guest_review_received",
  "birthday",
  "anniversary",
  "scheduled_datetime",
  "guest_inactivity",
] as const;

const NODE_TYPES = ["action", "condition", "delay"] as const;
const ACTIONS = [
  "send_whatsapp_message",
  "send_email",
  "send_sms",
  "create_staff_notification",
  "update_crm_segment",
  "create_task",
  "send_payment_reminder",
  "send_booking_reminder",
  "trigger_webhook",
] as const;
const CONDITION_OPERATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists"];
const ACTIVE_BOOKING_STATUSES = ["confirmed", "checked_in", "in_house", "checked_out"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_WORKFLOW_NODES = 80;

type JsonObject = Record<string, unknown>;
type WorkflowNode = {
  id: string;
  type: (typeof NODE_TYPES)[number];
  action?: (typeof ACTIONS)[number];
  config: JsonObject;
  nextNodeId?: string;
  trueNodeId?: string;
  falseNodeId?: string;
};
type WorkflowDefinition = {
  trigger: { type: (typeof AUTOMATION_TRIGGERS)[number]; config: JsonObject };
  startNodeId: string;
  nodes: WorkflowNode[];
};

function objectValue(value: unknown, name: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException(`${name} must be an object`);
  }
  return value as JsonObject;
}

function textValue(value: unknown, name: string, maximum = 180): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${name} is required and must be at most ${maximum} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, name: string, maximum = 1000): string | null {
  if (value === undefined || value === null || value === "") return null;
  return textValue(value, name, maximum);
}

function jsonObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
}

function safeError(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1000) : "Automation execution failed";
}

function triggerType(value: unknown): (typeof AUTOMATION_TRIGGERS)[number] {
  const trigger = textValue(value, "Trigger", 50);
  if (!AUTOMATION_TRIGGERS.includes(trigger as (typeof AUTOMATION_TRIGGERS)[number])) {
    throw new BadRequestException("Unsupported workflow trigger");
  }
  return trigger as (typeof AUTOMATION_TRIGGERS)[number];
}

function workflowDefinition(value: unknown): WorkflowDefinition {
  const definition = objectValue(value, "Workflow definition");
  const trigger = objectValue(definition.trigger, "Workflow trigger");
  const type = triggerType(trigger.type);
  const config =
    trigger.config === undefined ? {} : objectValue(trigger.config, "Trigger configuration");
  if (
    !Array.isArray(definition.nodes) ||
    definition.nodes.length < 1 ||
    definition.nodes.length > MAX_WORKFLOW_NODES
  ) {
    throw new BadRequestException(
      `A workflow must contain between 1 and ${MAX_WORKFLOW_NODES} nodes`,
    );
  }
  const nodes: WorkflowNode[] = definition.nodes.map((value, index) => {
    const node = objectValue(value, `Node ${index + 1}`);
    const id = textValue(node.id, "Node ID", 80);
    if (typeof node.type !== "string" || !NODE_TYPES.includes(node.type as WorkflowNode["type"])) {
      throw new BadRequestException(`Node ${id} has an unsupported type`);
    }
    const typeValue = node.type as WorkflowNode["type"];
    const nodeConfig =
      node.config === undefined ? {} : objectValue(node.config, `Node ${id} configuration`);
    const action =
      node.action === undefined
        ? undefined
        : typeof node.action === "string" &&
            ACTIONS.includes(node.action as (typeof ACTIONS)[number])
          ? (node.action as (typeof ACTIONS)[number])
          : (() => {
              throw new BadRequestException(`Node ${id} has an unsupported action`);
            })();
    if (typeValue === "action" && !action) {
      throw new BadRequestException(`Action node ${id} must select an action`);
    }
    if (typeValue !== "action" && action) {
      throw new BadRequestException(`Only action nodes can select an action`);
    }
    const nextNodeId = optionalText(node.nextNodeId, "Next node ID", 80) ?? undefined;
    const trueNodeId = optionalText(node.trueNodeId, "True branch node ID", 80) ?? undefined;
    const falseNodeId = optionalText(node.falseNodeId, "False branch node ID", 80) ?? undefined;
    if (typeValue === "condition") {
      textValue(nodeConfig.field, "Condition field", 120);
      if (!CONDITION_OPERATORS.includes(String(nodeConfig.operator))) {
        throw new BadRequestException(`Condition node ${id} has an unsupported operator`);
      }
    }
    if (typeValue === "delay") {
      const minutes = Number(nodeConfig.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10_080) {
        throw new BadRequestException(`Delay node ${id} must wait from 1 minute to 7 days`);
      }
    }
    if (typeValue === "condition" && (!trueNodeId || !falseNodeId)) {
      throw new BadRequestException(`Condition node ${id} must connect both branches`);
    }
    if (typeValue !== "condition" && (trueNodeId || falseNodeId)) {
      throw new BadRequestException(`Only condition nodes can connect conditional branches`);
    }
    return {
      id,
      type: typeValue,
      ...(action ? { action } : {}),
      config: nodeConfig,
      nextNodeId,
      trueNodeId,
      falseNodeId,
    };
  });
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodeIds.size !== nodes.length)
    throw new BadRequestException("Workflow node IDs must be unique");
  const startNodeId = textValue(definition.startNodeId, "Start node ID", 80);
  if (!nodeIds.has(startNodeId))
    throw new BadRequestException("Workflow start node does not exist");
  for (const node of nodes) {
    for (const target of [node.nextNodeId, node.trueNodeId, node.falseNodeId]) {
      if (target && !nodeIds.has(target)) {
        throw new BadRequestException(`Node ${node.id} connects to a node that does not exist`);
      }
    }
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new BadRequestException("Workflow branches cannot contain cycles");
    if (visited.has(id)) return;
    visiting.add(id);
    const node = byId.get(id)!;
    for (const target of [node.nextNodeId, node.trueNodeId, node.falseNodeId]) {
      if (target) visit(target);
    }
    visiting.delete(id);
    visited.add(id);
  };
  visit(startNodeId);
  if (visited.size !== nodes.length)
    throw new BadRequestException("Every workflow node must be connected");
  if (type === "scheduled_datetime") {
    const scheduledAt = config.scheduledAt;
    const relativeTo = config.relativeTo;
    const abandonedBooking = config.abandonedBooking === true;
    if (
      scheduledAt !== undefined &&
      (typeof scheduledAt !== "string" || !Number.isFinite(Date.parse(scheduledAt)))
    ) {
      throw new BadRequestException("Scheduled trigger time must be a valid ISO date/time");
    }
    if (
      relativeTo !== undefined &&
      relativeTo !== "booking.checkIn" &&
      relativeTo !== "booking.checkOut"
    ) {
      throw new BadRequestException("Scheduled trigger must use a supported booking date");
    }
    if (relativeTo && !Number.isInteger(Number(config.offsetMinutes))) {
      throw new BadRequestException(
        "Booking-relative scheduling requires an integer offsetMinutes",
      );
    }
    if (!scheduledAt && !relativeTo && !abandonedBooking) {
      throw new BadRequestException(
        "Configure a scheduled time, booking-relative date, or abandoned booking trigger",
      );
    }
  }
  if (type === "guest_inactivity") {
    const days = Number(config.inactiveDays ?? 365);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new BadRequestException("Guest inactivity must be from 1 to 3650 days");
    }
  }
  return { trigger: { type, config }, startNodeId, nodes };
}

function conditionResult(node: WorkflowNode, context: JsonObject): boolean {
  const field = String(node.config.field);
  const actual = field.split(".").reduce<unknown>((value, segment) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    return (value as JsonObject)[segment];
  }, context);
  const expected = node.config.value;
  switch (node.config.operator) {
    case "exists":
      return actual !== undefined && actual !== null;
    case "eq":
      return String(actual ?? "") === String(expected ?? "");
    case "neq":
      return String(actual ?? "") !== String(expected ?? "");
    case "contains":
      return Array.isArray(actual)
        ? actual.some((item) => String(item) === String(expected))
        : typeof actual === "string" && actual.includes(String(expected));
    case "gt":
      return Number(actual) > Number(expected);
    case "gte":
      return Number(actual) >= Number(expected);
    case "lt":
      return Number(actual) < Number(expected);
    case "lte":
      return Number(actual) <= Number(expected);
    default:
      return false;
  }
}

function renderText(template: string, values: JsonObject): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, key: string) => {
    const value = key.split(".").reduce<unknown>((current, part) => {
      if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
      return (current as JsonObject)[part];
    }, values);
    if (value === undefined || value === null) return "";
    return String(value);
  });
}

function currentDateKey(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function localMidnightUtc(date: Date, timezone: string): Date {
  const day = date.toISOString().slice(0, 10);
  const [year, month, dateOfMonth] = day.split("-").map(Number);
  const targetWallTime = Date.UTC(year, month - 1, dateOfMonth);
  let candidate = targetWallTime;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(candidate));
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
    const observedWallTime = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second,
    );
    candidate += targetWallTime - observedWallTime;
  }
  return new Date(candidate);
}

function publicAddress(address: string, family: number): boolean {
  if (family === 4) {
    const [first, second, third] = address.split(".").map(Number);
    return !(
      first === 0 ||
      first === 10 ||
      first === 127 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 0 && third === 0) ||
      (first === 192 && second === 0 && third === 2) ||
      (first === 192 && second === 168) ||
      (first === 192 && second === 88 && third === 99) ||
      (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) ||
      (first === 203 && second === 0 && third === 113) ||
      first >= 224
    );
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    return !(
      normalized === "::" ||
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb") ||
      normalized.startsWith("ff") ||
      normalized.startsWith("2001:db8:") ||
      normalized.startsWith("::ffff:")
    );
  }
  return false;
}

function defaultDefinitions() {
  const actionNode = (
    id: string,
    action: (typeof ACTIONS)[number],
    config: JsonObject,
    nextNodeId?: string,
  ) => ({ id, type: "action", action, config, ...(nextNodeId ? { nextNodeId } : {}) });
  const delayNode = (id: string, minutes: number, nextNodeId: string) => ({
    id,
    type: "delay",
    config: { minutes },
    nextNodeId,
  });
  return [
    {
      name: "Booking confirmation",
      description: "Send a transactional confirmation when a new reservation is created.",
      triggerType: "new_booking",
      definition: {
        trigger: { type: "new_booking", config: {} },
        startNodeId: "send-confirmation",
        nodes: [
          actionNode("send-confirmation", "send_email", { templateCode: "booking_confirmation" }),
        ],
      },
    },
    {
      name: "Payment reminder",
      description: "Check outstanding payment before sending a transactional reminder.",
      triggerType: "payment_failed",
      definition: {
        trigger: { type: "payment_failed", config: {} },
        startNodeId: "payment-reminder",
        nodes: [
          actionNode("payment-reminder", "send_payment_reminder", {
            templateCode: "payment_reminder",
            channel: "email",
          }),
        ],
      },
    },
    {
      name: "Pre-arrival communication",
      description: "Send a reminder one day before the reservation check-in date.",
      triggerType: "scheduled_datetime",
      definition: {
        trigger: {
          type: "scheduled_datetime",
          config: { relativeTo: "booking.checkIn", offsetMinutes: -1440 },
        },
        startNodeId: "pre-arrival",
        nodes: [actionNode("pre-arrival", "send_email", { templateCode: "pre_arrival" })],
      },
    },
    {
      name: "Check-in reminder",
      description: "Send check-in information on the arrival date.",
      triggerType: "scheduled_datetime",
      definition: {
        trigger: {
          type: "scheduled_datetime",
          config: { relativeTo: "booking.checkIn", offsetMinutes: -120 },
        },
        startNodeId: "checkin-reminder",
        nodes: [
          actionNode("checkin-reminder", "send_booking_reminder", {
            templateCode: "checkin_reminder",
            channel: "email",
          }),
        ],
      },
    },
    {
      name: "During-stay satisfaction",
      description: "Check in with the guest one day after actual check-in.",
      triggerType: "guest_check_in",
      definition: {
        trigger: { type: "guest_check_in", config: {} },
        startNodeId: "wait-during-stay",
        nodes: [
          delayNode("wait-during-stay", 1440, "during-stay-message"),
          actionNode("during-stay-message", "send_email", {
            templateCode: "during_stay_satisfaction",
          }),
        ],
      },
    },
    {
      name: "Checkout reminder",
      description: "Send a checkout reminder two hours before scheduled checkout.",
      triggerType: "scheduled_datetime",
      definition: {
        trigger: {
          type: "scheduled_datetime",
          config: { relativeTo: "booking.checkOut", offsetMinutes: -120 },
        },
        startNodeId: "checkout-reminder",
        nodes: [
          actionNode("checkout-reminder", "send_booking_reminder", {
            templateCode: "checkout_reminder",
            channel: "email",
          }),
        ],
      },
    },
    {
      name: "Post-stay feedback",
      description: "Request feedback after the reservation is checked out.",
      triggerType: "guest_check_out",
      definition: {
        trigger: { type: "guest_check_out", config: {} },
        startNodeId: "wait-feedback",
        nodes: [
          delayNode("wait-feedback", 120, "feedback-request"),
          actionNode("feedback-request", "send_email", { templateCode: "feedback_request" }),
        ],
      },
    },
    {
      name: "Review request",
      description: "Ask the guest to leave a review after their stay.",
      triggerType: "guest_check_out",
      definition: {
        trigger: { type: "guest_check_out", config: {} },
        startNodeId: "wait-review",
        nodes: [
          delayNode("wait-review", 1440, "review-request"),
          actionNode("review-request", "send_email", { templateCode: "review_request" }),
        ],
      },
    },
    {
      name: "Abandoned booking follow-up",
      description:
        "Create a staff follow-up task for an expired booking hold; guest marketing is not sent without verified consent.",
      triggerType: "scheduled_datetime",
      definition: {
        trigger: { type: "scheduled_datetime", config: { abandonedBooking: true } },
        startNodeId: "abandoned-follow-up",
        nodes: [
          actionNode("abandoned-follow-up", "create_staff_notification", {
            title: "Review abandoned booking",
            description:
              "A booking hold expired without a reservation. Contact the guest only where valid marketing consent exists.",
          }),
        ],
      },
    },
    {
      name: "Repeat guest campaign",
      description: "Send a marketing campaign only to opted-in returning guests.",
      triggerType: "guest_inactivity",
      definition: {
        trigger: { type: "guest_inactivity", config: { inactiveDays: 365, minimumBookings: 2 } },
        startNodeId: "repeat-guest",
        nodes: [
          actionNode("repeat-guest", "send_email", { templateCode: "repeat_guest_campaign" }),
        ],
      },
    },
  ];
}

@Injectable()
export class AutomationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly communications: CommunicationsService,
    @InjectQueue(AUTOMATION_QUEUE) private readonly queue: Queue,
  ) {}

  async listWorkflows(resortId: string) {
    await this.ensureDefaults(resortId);
    return this.prisma.automationWorkflow.findMany({
      where: { resortId, deletedAt: null },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    });
  }

  async createWorkflow(resortId: string, actorId: string, body: JsonObject) {
    const name = textValue(body.name, "Workflow name", 120);
    const definition = workflowDefinition(body.definition);
    const description = optionalText(body.description, "Description", 1000);
    const workflow = await this.prisma.$transaction(async (tx) => {
      const created = await tx.automationWorkflow.create({
        data: {
          resortId,
          name,
          description,
          triggerType: definition.trigger.type,
          status: "draft",
          definition: definition as Prisma.InputJsonObject,
        },
      });
      await tx.automationWorkflowVersion.create({
        data: {
          resortId,
          workflowId: created.id,
          version: 1,
          definition: definition as Prisma.InputJsonObject,
          createdByUserId: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "automation.workflow.created",
          entityType: "automation_workflow",
          entityId: created.id,
          afterData: { name, version: 1, triggerType: definition.trigger.type },
        },
      });
      return created;
    });
    return workflow;
  }

  async updateWorkflow(resortId: string, actorId: string, workflowId: string, body: JsonObject) {
    const existing = await this.prisma.automationWorkflow.findFirst({
      where: { id: workflowId, resortId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException("Workflow not found");
    const name =
      body.name === undefined ? existing.name : textValue(body.name, "Workflow name", 120);
    const description =
      body.description === undefined
        ? existing.description
        : optionalText(body.description, "Description", 1000);
    const definition =
      body.definition === undefined
        ? workflowDefinition(existing.definition)
        : workflowDefinition(body.definition);
    const nextVersion = existing.version + 1;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.automationWorkflow.update({
        where: { id: existing.id },
        data: {
          name,
          description,
          triggerType: definition.trigger.type,
          definition: definition as Prisma.InputJsonObject,
          status: "draft",
          version: nextVersion,
        },
      });
      await tx.automationWorkflowVersion.create({
        data: {
          resortId,
          workflowId,
          version: nextVersion,
          definition: definition as Prisma.InputJsonObject,
          createdByUserId: actorId,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: actorId,
          action: "automation.workflow.version_created",
          entityType: "automation_workflow",
          entityId: workflowId,
          beforeData: { version: existing.version, status: existing.status },
          afterData: { version: nextVersion, status: "draft" },
        },
      });
      return updated;
    });
  }

  async versions(resortId: string, workflowId: string) {
    await this.requireWorkflow(resortId, workflowId);
    return this.prisma.automationWorkflowVersion.findMany({
      where: { resortId, workflowId },
      orderBy: { version: "desc" },
    });
  }

  async setWorkflowStatus(
    resortId: string,
    actorId: string,
    workflowId: string,
    status: "active" | "paused",
  ) {
    const workflow = await this.requireWorkflow(resortId, workflowId);
    if (status === "active") workflowDefinition(workflow.definition);
    const updated = await this.prisma.automationWorkflow.update({
      where: { id: workflow.id },
      data: { status },
    });
    await this.audit(resortId, actorId, `automation.workflow.${status}`, workflowId, {
      version: workflow.version,
    });
    return updated;
  }

  async executionHistory(resortId: string, query: Record<string, unknown>) {
    const workflowId = optionalText(query.workflowId, "Workflow ID", 36);
    const status = optionalText(query.status, "Execution status", 30);
    return this.prisma.automationLog.findMany({
      where: {
        resortId,
        ...(workflowId ? { workflowId } : {}),
        ...(status ? { status } : {}),
      },
      include: {
        workflow: { select: { id: true, name: true } },
        actionExecutions: { orderBy: { startedAt: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async retryExecution(resortId: string, actorId: string, executionId: string) {
    const execution = await this.prisma.automationLog.findFirst({
      where: { id: executionId, resortId, status: "failed" },
    });
    if (!execution) throw new NotFoundException("Failed workflow execution not found");
    await this.prisma.automationLog.update({
      where: { id: execution.id },
      data: { status: "queued", errorMessage: null, completedAt: null },
    });
    await this.queue.add(
      "execute",
      { executionId: execution.id },
      {
        jobId: `automation-run-retry-${execution.id}-${Date.now()}`,
        attempts: 5,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    );
    await this.audit(resortId, actorId, "automation.execution.retried", execution.id, {});
    return { id: execution.id, status: "queued" };
  }

  async testWorkflow(resortId: string, workflowId: string, body: JsonObject) {
    const workflow = await this.requireWorkflow(resortId, workflowId);
    const definition = workflowDefinition(workflow.definition);
    const context = objectValue(body.triggerPayload ?? {}, "Test trigger payload");
    const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
    const visited: Array<{ nodeId: string; type: string; action?: string; outcome?: string }> = [];
    let current: string | undefined = definition.startNodeId;
    while (current && visited.length < MAX_WORKFLOW_NODES) {
      const node = nodes.get(current);
      if (!node) throw new ConflictException("Workflow contains a disconnected node");
      if (node.type === "condition") {
        const result = conditionResult(node, context);
        visited.push({ nodeId: node.id, type: node.type, outcome: String(result) });
        current = result ? node.trueNodeId : node.falseNodeId;
      } else {
        visited.push({
          nodeId: node.id,
          type: node.type,
          ...(node.action ? { action: node.action } : {}),
        });
        current = node.nextNodeId;
      }
    }
    return {
      dryRun: true,
      sideEffectsPerformed: false,
      workflowId: workflow.id,
      version: workflow.version,
      trigger: definition.trigger,
      path: visited,
      message: "Dry run completed; no messages, webhooks, or staff tasks were created.",
    };
  }

  async listStaffTasks(resortId: string, status?: string) {
    return this.prisma.automationStaffTask.findMany({
      where: { resortId, ...(status ? { status } : {}) },
      include: {
        assignedTo: { select: { id: true, displayName: true, email: true } },
        workflow: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 250,
    });
  }

  async updateStaffTask(resortId: string, actorId: string, taskId: string, status: unknown) {
    if (status !== "open" && status !== "completed" && status !== "dismissed") {
      throw new BadRequestException("Task status must be open, completed, or dismissed");
    }
    const task = await this.prisma.automationStaffTask.findFirst({
      where: { id: taskId, resortId },
    });
    if (!task) throw new NotFoundException("Automation task not found");
    const updated = await this.prisma.automationStaffTask.update({
      where: { id: task.id },
      data: {
        status,
        completedAt: status === "completed" ? new Date() : null,
      },
    });
    await this.audit(resortId, actorId, "automation.staff_task.updated", task.id, { status });
    return updated;
  }

  async scanEvents() {
    await this.enqueueScheduledEvents();
    await this.prisma.automationEvent.updateMany({
      where: { status: "processing", updatedAt: { lt: new Date(Date.now() - 120_000) } },
      data: { status: "retry_wait", nextAttemptAt: new Date() },
    });
    const events = await this.prisma.automationEvent.findMany({
      where: {
        status: { in: ["pending", "retry_wait"] },
        nextAttemptAt: { lte: new Date() },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 100,
    });
    let enqueued = 0;
    for (const event of events) {
      await this.queue.add(
        "dispatch-event",
        { eventId: event.id },
        {
          jobId: `automation-event-${event.id}-${event.attemptCount + 1}`,
          attempts: 5,
          backoff: { type: "exponential", delay: 1000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      );
      await this.prisma.automationEvent.updateMany({
        where: { id: event.id, status: { in: ["pending", "retry_wait"] } },
        data: {
          status: "processing",
          attemptCount: { increment: 1 },
          errorMessage: null,
        },
      });
      enqueued += 1;
    }
    return enqueued;
  }

  async dispatchEvent(eventId: string) {
    const event = await this.prisma.automationEvent.findUnique({ where: { id: eventId } });
    if (!event || event.status === "processed") return;
    try {
      const payload = jsonObject(event.payload);
      const targetedWorkflowId =
        typeof payload.workflowId === "string" ? payload.workflowId : undefined;
      const workflows = await this.prisma.automationWorkflow.findMany({
        where: {
          resortId: event.resortId,
          triggerType: event.triggerType,
          status: "active",
          deletedAt: null,
          archivedAt: null,
          ...(targetedWorkflowId ? { id: targetedWorkflowId } : {}),
        },
      });
      for (const workflow of workflows) {
        const version = await this.prisma.automationWorkflowVersion.findUnique({
          where: { workflowId_version: { workflowId: workflow.id, version: workflow.version } },
          select: { definition: true },
        });
        if (!version) throw new Error(`Workflow version ${workflow.version} is missing`);
        const key = `${event.id}:${workflow.id}`;
        let execution = await this.prisma.automationLog.findUnique({
          where: { resortId_executionKey: { resortId: event.resortId, executionKey: key } },
        });
        try {
          execution ??= await this.prisma.automationLog.create({
            data: {
              resortId: event.resortId,
              workflowId: workflow.id,
              workflowVersion: workflow.version,
              executionKey: key,
              status: "queued",
              triggerPayload: event.payload as Prisma.InputJsonValue,
              definition: version.definition as Prisma.InputJsonValue,
              currentNodeId: workflowDefinition(version.definition).startNodeId,
              context: event.payload as Prisma.InputJsonValue,
            },
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            execution = await this.prisma.automationLog.findUnique({
              where: { resortId_executionKey: { resortId: event.resortId, executionKey: key } },
            });
            if (!execution) throw error;
          } else {
            throw error;
          }
        }
        if (!execution || execution.status === "completed") continue;
        await this.queue.add(
          "execute",
          { executionId: execution.id },
          {
            jobId: `automation-run-${execution.id}-${Date.now()}`,
            attempts: 5,
            backoff: { type: "exponential", delay: 1000 },
            removeOnComplete: 500,
            removeOnFail: 1000,
          },
        );
      }
      await this.prisma.automationEvent.update({
        where: { id: event.id },
        data: { status: "processed", processedAt: new Date(), errorMessage: null },
      });
    } catch (error) {
      const attempt = event.attemptCount;
      await this.prisma.automationEvent.update({
        where: { id: event.id },
        data: {
          status: attempt >= 5 ? "failed" : "retry_wait",
          attemptCount: { increment: 1 },
          nextAttemptAt: new Date(Date.now() + Math.min(60 * 60_000, 1000 * 2 ** attempt)),
          errorMessage: safeError(error),
        },
      });
      throw error;
    }
  }

  async execute(executionId: string) {
    const execution = await this.prisma.automationLog.findUnique({
      where: { id: executionId },
    });
    if (!execution || execution.status === "completed") return;
    const definition = workflowDefinition(execution.definition);
    const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
    let context = jsonObject(execution.context);
    const hydrated = await this.hydrateContext(
      execution.resortId,
      jsonObject(execution.triggerPayload),
    );
    context = { ...context, ...hydrated };
    let current = execution.currentNodeId ?? definition.startNodeId;
    await this.prisma.automationLog.update({
      where: { id: execution.id },
      data: {
        status: "running",
        attemptCount: { increment: 1 },
        startedAt: new Date(),
        errorMessage: null,
        context: context as Prisma.InputJsonObject,
      },
    });
    try {
      let processed = 0;
      while (current && processed++ < MAX_WORKFLOW_NODES) {
        const node = nodes.get(current);
        if (!node) throw new Error(`Workflow node ${current} was not found`);
        if (node.type === "condition") {
          current = conditionResult(node, context) ? node.trueNodeId! : node.falseNodeId!;
          await this.prisma.automationLog.update({
            where: { id: execution.id },
            data: {
              currentNodeId: current,
              output: { lastNodeId: node.id, condition: conditionResult(node, context) },
            },
          });
          continue;
        }
        if (node.type === "delay") {
          const nextNodeId = node.nextNodeId ?? null;
          const delay = Number(node.config.minutes) * 60_000;
          await this.prisma.automationLog.update({
            where: { id: execution.id },
            data: { status: "waiting", currentNodeId: node.id },
          });
          if (nextNodeId) {
            await this.queue.add(
              "execute",
              { executionId: execution.id },
              {
                jobId: `automation-resume-${execution.id}-${node.id}`,
                delay,
                attempts: 5,
                backoff: { type: "exponential", delay: 1000 },
                removeOnComplete: 500,
                removeOnFail: 1000,
              },
            );
            await this.prisma.automationLog.update({
              where: { id: execution.id },
              data: { currentNodeId: nextNodeId },
            });
          } else {
            await this.prisma.automationLog.update({
              where: { id: execution.id },
              data: { status: "completed", completedAt: new Date(), currentNodeId: null },
            });
          }
          return;
        }
        const result = await this.executeActionNode(execution, node, context);
        context = { ...context, lastAction: result };
        current = node.nextNodeId ?? "";
        await this.prisma.automationLog.update({
          where: { id: execution.id },
          data: {
            currentNodeId: current || null,
            context: context as Prisma.InputJsonObject,
            output: {
              ...jsonObject(execution.output),
              lastNodeId: node.id,
              lastAction: result as Prisma.InputJsonValue,
            },
          },
        });
      }
      if (processed > MAX_WORKFLOW_NODES)
        throw new Error("Workflow exceeded the maximum node execution count");
      await this.prisma.automationLog.update({
        where: { id: execution.id },
        data: { status: "completed", completedAt: new Date(), currentNodeId: null },
      });
    } catch (error) {
      await this.prisma.automationLog.update({
        where: { id: execution.id },
        data: { status: "failed", completedAt: new Date(), errorMessage: safeError(error) },
      });
      throw error;
    }
  }

  private async executeActionNode(
    execution: { id: string; resortId: string; workflowId: string; executionKey: string | null },
    node: WorkflowNode,
    context: JsonObject,
  ) {
    const prior = await this.prisma.automationActionExecution.findUnique({
      where: { workflowLogId_nodeId: { workflowLogId: execution.id, nodeId: node.id } },
    });
    if (prior?.status === "completed") return prior.result ?? {};
    const actionExecution = await this.prisma.automationActionExecution.upsert({
      where: { workflowLogId_nodeId: { workflowLogId: execution.id, nodeId: node.id } },
      create: {
        resortId: execution.resortId,
        workflowLogId: execution.id,
        nodeId: node.id,
        status: "started",
      },
      update: {
        status: "started",
        attemptCount: { increment: 1 },
        errorMessage: null,
        completedAt: null,
      },
    });
    if (actionExecution.status === "completed") return actionExecution.result ?? {};
    try {
      const result = await this.performAction(
        execution,
        node,
        context,
        `${execution.executionKey ?? execution.id}:${node.id}`,
      );
      await this.prisma.automationActionExecution.update({
        where: { id: actionExecution.id },
        data: {
          status: "completed",
          result: result as Prisma.InputJsonObject,
          completedAt: new Date(),
          errorMessage: null,
        },
      });
      return result;
    } catch (error) {
      await this.prisma.automationActionExecution.update({
        where: { id: actionExecution.id },
        data: { status: "failed", errorMessage: safeError(error) },
      });
      throw error;
    }
  }

  private async performAction(
    execution: { id: string; resortId: string; workflowId: string },
    node: WorkflowNode,
    context: JsonObject,
    idempotencyKey: string,
  ): Promise<JsonObject> {
    const config = node.config;
    const guestId = typeof context.guestId === "string" ? context.guestId : undefined;
    const bookingId = typeof context.bookingId === "string" ? context.bookingId : undefined;
    switch (node.action) {
      case "send_whatsapp_message":
      case "send_email":
      case "send_sms": {
        if (!guestId) throw new BadRequestException("This workflow event has no associated guest");
        const channel = {
          send_whatsapp_message: "whatsapp",
          send_email: "email",
          send_sms: "sms",
        }[node.action]!;
        const notification = await this.communications.enqueueAutomationMessage(
          execution.resortId,
          guestId,
          bookingId ?? null,
          channel,
          config.templateCode,
          `automation:${idempotencyKey}`,
        );
        return { notificationId: notification.id, status: notification.status };
      }
      case "send_payment_reminder": {
        if (!bookingId) throw new BadRequestException("Payment reminder requires a booking");
        const booking = await this.prisma.booking.findFirst({
          where: { id: bookingId, resortId: execution.resortId, deletedAt: null },
          include: { payments: { include: { refunds: true } } },
        });
        if (!booking) throw new NotFoundException("Workflow booking not found");
        const collected = booking.payments
          .filter((payment) => ["succeeded", "paid", "completed"].includes(payment.status))
          .reduce(
            (sum, payment) =>
              sum +
              Number(payment.amount) -
              payment.refunds
                .filter((refund) => ["succeeded", "completed"].includes(refund.status))
                .reduce((refundSum, refund) => refundSum + Number(refund.amount), 0),
            0,
          );
        if (Number(booking.total) - collected <= 0) {
          return { skipped: true, reason: "Reservation has no outstanding balance" };
        }
        return this.sendWorkflowMessage(
          execution,
          guestId,
          bookingId,
          config,
          "email",
          idempotencyKey,
        );
      }
      case "send_booking_reminder": {
        if (!bookingId) throw new BadRequestException("Booking reminder requires a booking");
        const booking = await this.prisma.booking.findFirst({
          where: {
            id: bookingId,
            resortId: execution.resortId,
            deletedAt: null,
            status: { notIn: ["cancelled", "canceled", "no_show", "checked_out"] },
          },
          select: { id: true },
        });
        if (!booking) return { skipped: true, reason: "Reservation is no longer active" };
        return this.sendWorkflowMessage(
          execution,
          guestId,
          bookingId,
          config,
          "email",
          idempotencyKey,
        );
      }
      case "create_staff_notification":
      case "create_task": {
        const title = renderText(textValue(config.title, "Task title", 180), context);
        const description = optionalText(config.description, "Task description", 2000);
        const assignedToUserId = optionalText(config.assignedToUserId, "Assigned staff ID", 36);
        if (assignedToUserId) {
          await this.assertResortStaff(execution.resortId, assignedToUserId);
        }
        const task = await this.prisma.automationStaffTask.upsert({
          where: {
            resortId_executionKey: { resortId: execution.resortId, executionKey: idempotencyKey },
          },
          create: {
            resortId: execution.resortId,
            workflowId: execution.workflowId,
            executionKey: idempotencyKey,
            taskType: node.action === "create_task" ? "task" : "notification",
            title,
            description: description ? renderText(description, context) : null,
            assignedToUserId,
          },
          update: {},
        });
        return { staffTaskId: task.id, status: task.status };
      }
      case "update_crm_segment": {
        if (!guestId) throw new BadRequestException("CRM segment update requires a guest");
        const segment = textValue(config.segment, "CRM segment", 80);
        const updated = await this.prisma.guest.updateMany({
          where: {
            id: guestId,
            resortId: execution.resortId,
            deletedAt: null,
            status: { not: "merged" },
          },
          data: { automationSegment: segment },
        });
        if (!updated.count) throw new NotFoundException("Workflow guest not found");
        await this.prisma.auditLog.create({
          data: {
            resortId: execution.resortId,
            action: "automation.crm_segment.updated",
            entityType: "guest",
            entityId: guestId,
            afterData: { segment },
          },
        });
        return { guestId, segment };
      }
      case "trigger_webhook":
        return this.triggerWebhook(execution.resortId, node, context, idempotencyKey);
      default:
        throw new BadRequestException(`Unsupported workflow action ${String(node.action)}`);
    }
  }

  private async sendWorkflowMessage(
    execution: { resortId: string },
    guestId: string | undefined,
    bookingId: string,
    config: JsonObject,
    defaultChannel: string,
    idempotencyKey: string,
  ) {
    if (!guestId) throw new BadRequestException("This workflow event has no associated guest");
    const notification = await this.communications.enqueueAutomationMessage(
      execution.resortId,
      guestId,
      bookingId,
      config.channel ?? defaultChannel,
      config.templateCode,
      `automation:${idempotencyKey}`,
    );
    return { notificationId: notification.id, status: notification.status };
  }

  private async triggerWebhook(
    resortId: string,
    node: WorkflowNode,
    context: JsonObject,
    idempotencyKey: string,
  ) {
    const address = textValue(node.config.url, "Webhook URL", 2000);
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new BadRequestException("Webhook URL is invalid");
    }
    const hostname = url.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local")
    ) {
      throw new BadRequestException("Webhook URL must use HTTPS and a public host");
    }
    const literalFamily = isIP(hostname);
    const addresses = literalFamily
      ? [{ address: hostname, family: literalFamily }]
      : await lookup(hostname, { all: true, verbatim: true });
    const publicAddresses = addresses.filter((entry) => publicAddress(entry.address, entry.family));
    if (!publicAddresses.length || publicAddresses.length !== addresses.length) {
      throw new BadRequestException("Webhook host must resolve only to public IP addresses");
    }
    const resolvedAddress = publicAddresses[0];
    const payload = JSON.stringify({
      event: "resortos.automation",
      resortId,
      trigger: context.triggerType ?? null,
      payload: context.triggerPayload ?? {},
    });
    const statusCode = await new Promise<number>((resolve, reject) => {
      const request = httpsRequest(
        url,
        {
          method: "POST",
          timeout: 10_000,
          lookup: (_hostname, _options, callback) => {
            callback(null, resolvedAddress.address, resolvedAddress.family);
          },
          headers: {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(payload),
            "idempotency-key": `automation:${idempotencyKey}`,
          },
        },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.on("timeout", () => request.destroy(new Error("Workflow webhook timed out")));
      request.on("error", reject);
      request.end(payload);
    });
    if (statusCode < 200 || statusCode >= 300) {
      throw new ServiceUnavailableException(`Workflow webhook returned HTTP ${statusCode}`);
    }
    return { status: statusCode };
  }

  private async hydrateContext(resortId: string, payload: JsonObject): Promise<JsonObject> {
    const guestId = typeof payload.guestId === "string" ? payload.guestId : undefined;
    const bookingId = typeof payload.bookingId === "string" ? payload.bookingId : undefined;
    const [resort, guest, booking] = await Promise.all([
      this.prisma.resort.findFirst({
        where: { id: resortId, deletedAt: null, status: "active" },
        select: { id: true, name: true, timezone: true, currency: true },
      }),
      guestId
        ? this.prisma.guest.findFirst({
            where: { id: guestId, resortId, deletedAt: null, status: "active" },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              automationSegment: true,
            },
          })
        : Promise.resolve(null),
      bookingId
        ? this.prisma.booking.findFirst({
            where: { id: bookingId, resortId, deletedAt: null },
            select: {
              id: true,
              reference: true,
              status: true,
              paymentStatus: true,
              checkIn: true,
              checkOut: true,
              total: true,
              currency: true,
              guestId: true,
            },
          })
        : Promise.resolve(null),
    ]);
    if (!resort) throw new NotFoundException("Resort is unavailable");
    if (guestId && !guest) throw new NotFoundException("Workflow guest is unavailable");
    if (bookingId && !booking) throw new NotFoundException("Workflow reservation is unavailable");
    return {
      resort,
      guest,
      booking,
      resortId,
      guestId: guest?.id ?? booking?.guestId ?? null,
      bookingId: booking?.id ?? null,
      triggerType: payload.triggerType ?? null,
      triggerPayload: payload,
    };
  }

  private async enqueueScheduledEvents() {
    const workflows = await this.prisma.automationWorkflow.findMany({
      where: {
        status: "active",
        triggerType: { in: ["scheduled_datetime", "birthday", "anniversary", "guest_inactivity"] },
        deletedAt: null,
        archivedAt: null,
        resort: { status: "active", deletedAt: null },
      },
      select: {
        id: true,
        resortId: true,
        triggerType: true,
        definition: true,
        resort: { select: { timezone: true } },
      },
      take: 1000,
    });
    const now = new Date();
    for (const workflow of workflows) {
      const definition = workflowDefinition(workflow.definition);
      if (workflow.triggerType === "scheduled_datetime") {
        await this.scheduleWorkflowEvents(
          { ...workflow, timezone: workflow.resort.timezone },
          definition,
          now,
        );
      } else if (workflow.triggerType === "guest_inactivity") {
        await this.scheduleInactiveGuests(
          { ...workflow, timezone: workflow.resort.timezone },
          definition,
          now,
        );
      }
    }
    const occasions = await this.prisma.$queryRaw<
      Array<{
        resortId: string;
        guestId: string;
        id: string;
        occasionType: string;
        localDate: string;
      }>
    >`
      SELECT o."resort_id" AS "resortId", o."guest_id" AS "guestId", o."id",
             o."occasion_type" AS "occasionType",
             to_char((CURRENT_TIMESTAMP AT TIME ZONE r."timezone")::date, 'YYYY-MM-DD') AS "localDate"
      FROM "guest_occasions" o
      JOIN "resorts" r ON r."id" = o."resort_id"
      JOIN "guests" g ON g."id" = o."guest_id"
      WHERE r."status" = 'active' AND r."deleted_at" IS NULL
        AND g."status" = 'active' AND g."deleted_at" IS NULL
        AND lower(o."occasion_type") IN ('birthday', 'anniversary', 'wedding_anniversary')
        AND to_char(o."occasion_date", 'MM-DD') =
            to_char((CURRENT_TIMESTAMP AT TIME ZONE r."timezone")::date, 'MM-DD')
      LIMIT 5000
    `;
    const occasionEvents = occasions.flatMap((occasion) => {
      const type = occasion.occasionType.toLowerCase() === "birthday" ? "birthday" : "anniversary";
      return workflows
        .filter((workflow) => workflow.triggerType === type)
        .map((workflow) => ({
          resortId: occasion.resortId,
          eventKey: `occasion:${workflow.id}:${occasion.id}:${occasion.localDate}`,
          triggerType: type,
          payload: {
            workflowId: workflow.id,
            guestId: occasion.guestId,
            occasionId: occasion.id,
            occasionType: occasion.occasionType,
          } as Prisma.InputJsonObject,
        }));
    });
    if (occasionEvents.length) {
      await this.prisma.automationEvent.createMany({ data: occasionEvents, skipDuplicates: true });
    }
  }

  private async scheduleWorkflowEvents(
    workflow: { id: string; resortId: string; timezone: string },
    definition: WorkflowDefinition,
    now: Date,
  ) {
    const config = definition.trigger.config;
    if (config.abandonedBooking === true) {
      const expiredHolds = await this.prisma.inventoryHold.findMany({
        where: {
          resortId: workflow.resortId,
          status: "expired",
          updatedAt: { gte: new Date(now.getTime() - 30 * 60_000) },
          bookings: { none: {} },
        },
        select: { id: true },
        take: 250,
      });
      for (const hold of expiredHolds) {
        await this.createEvent({
          resortId: workflow.resortId,
          eventKey: `abandoned-booking:${workflow.id}:${hold.id}`,
          triggerType: "scheduled_datetime",
          payload: { workflowId: workflow.id, holdId: hold.id },
        });
      }
      return;
    }
    if (typeof config.scheduledAt === "string") {
      const scheduledAt = new Date(config.scheduledAt);
      if (scheduledAt <= now && scheduledAt >= new Date(now.getTime() - 24 * 60 * 60_000)) {
        await this.createEvent({
          resortId: workflow.resortId,
          eventKey: `scheduled:${workflow.id}:${scheduledAt.toISOString()}`,
          triggerType: "scheduled_datetime",
          payload: { workflowId: workflow.id, scheduledAt: scheduledAt.toISOString() },
        });
      }
      return;
    }
    const relativeTo = config.relativeTo;
    if (relativeTo !== "booking.checkIn" && relativeTo !== "booking.checkOut") return;
    const offsetMinutes = Number(config.offsetMinutes);
    const dateField = relativeTo === "booking.checkIn" ? "checkIn" : "checkOut";
    const bookings = await this.prisma.booking.findMany({
      where: {
        resortId: workflow.resortId,
        deletedAt: null,
        status: { in: ACTIVE_BOOKING_STATUSES },
        [dateField]: { gte: new Date(now.getTime() - 3 * 24 * 60 * 60_000) },
      },
      select: { id: true, guestId: true, checkIn: true, checkOut: true },
      take: 1000,
    });
    for (const booking of bookings) {
      const date = dateField === "checkIn" ? booking.checkIn : booking.checkOut;
      const scheduledAt = localMidnightUtc(date, workflow.timezone);
      scheduledAt.setUTCMinutes(scheduledAt.getUTCMinutes() + offsetMinutes);
      if (scheduledAt <= now && scheduledAt >= new Date(now.getTime() - 30 * 60_000)) {
        await this.createEvent({
          resortId: workflow.resortId,
          eventKey: `scheduled:${workflow.id}:${booking.id}:${date.toISOString().slice(0, 10)}`,
          triggerType: "scheduled_datetime",
          payload: {
            workflowId: workflow.id,
            bookingId: booking.id,
            guestId: booking.guestId,
            scheduledAt: scheduledAt.toISOString(),
          },
        });
      }
    }
  }

  private async scheduleInactiveGuests(
    workflow: { id: string; resortId: string; timezone: string },
    definition: WorkflowDefinition,
    now: Date,
  ) {
    const days = Number(definition.trigger.config.inactiveDays ?? 365);
    const minimumBookings = Number(definition.trigger.config.minimumBookings ?? 1);
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60_000);
    const bookingCounts = await this.prisma.booking.groupBy({
      by: ["guestId"],
      where: { resortId: workflow.resortId, status: { in: ACTIVE_BOOKING_STATUSES } },
      _count: { _all: true },
    });
    const eligibleGuestIds = bookingCounts
      .filter((row) => row._count._all >= minimumBookings)
      .map((row) => row.guestId);
    if (!eligibleGuestIds.length) return;
    const guests = await this.prisma.guest.findMany({
      where: {
        resortId: workflow.resortId,
        id: { in: eligibleGuestIds },
        status: "active",
        deletedAt: null,
        bookings: {
          some: { resortId: workflow.resortId, status: { in: ACTIVE_BOOKING_STATUSES } },
        },
        NOT: {
          bookings: {
            some: {
              resortId: workflow.resortId,
              status: { in: ACTIVE_BOOKING_STATUSES },
              checkOut: { gte: cutoff },
            },
          },
        },
      },
      select: { id: true, updatedAt: true },
      take: 500,
    });
    const today = currentDateKey(workflow.timezone);
    const events = guests.map((guest) => ({
      resortId: workflow.resortId,
      eventKey: `inactivity:${workflow.id}:${guest.id}:${today}`,
      triggerType: "guest_inactivity",
      payload: {
        workflowId: workflow.id,
        guestId: guest.id,
        inactiveDays: days,
      } as Prisma.InputJsonObject,
    }));
    if (events.length)
      await this.prisma.automationEvent.createMany({ data: events, skipDuplicates: true });
  }

  private async createEvent(input: {
    resortId: string;
    eventKey: string;
    triggerType: string;
    payload: JsonObject;
  }) {
    await this.prisma.automationEvent.createMany({
      data: [{ ...input, payload: input.payload as Prisma.InputJsonObject }],
      skipDuplicates: true,
    });
  }

  private async ensureDefaults(resortId: string) {
    const definitions = defaultDefinitions();
    for (const candidate of definitions) {
      const definition = workflowDefinition(candidate.definition);
      const existing = await this.prisma.automationWorkflow.findUnique({
        where: { resortId_name: { resortId, name: candidate.name } },
        select: { id: true },
      });
      if (existing) continue;
      const created = await this.prisma.automationWorkflow.create({
        data: {
          resortId,
          name: candidate.name,
          description: candidate.description,
          triggerType: candidate.triggerType,
          status: "draft",
          definition: definition as Prisma.InputJsonObject,
          versions: {
            create: {
              resortId,
              version: 1,
              definition: definition as Prisma.InputJsonObject,
            },
          },
        },
      });
      if (!created.id) throw new Error("Default workflow could not be created");
    }
  }

  private async assertResortStaff(resortId: string, userId: string) {
    if (!UUID_PATTERN.test(userId)) throw new BadRequestException("Assigned staff ID is invalid");
    const staff = await this.prisma.userRole.findFirst({
      where: {
        resortId,
        userId,
        status: "active",
        role: { status: "active" },
        user: {
          status: "active",
          deletedAt: null,
          staff: { some: { resortId, status: "active", deletedAt: null } },
        },
      },
      select: { userId: true },
    });
    if (!staff) throw new BadRequestException("Assigned staff must be active in this resort");
  }

  private async requireWorkflow(resortId: string, workflowId: string) {
    const workflow = await this.prisma.automationWorkflow.findFirst({
      where: { id: workflowId, resortId, deletedAt: null },
    });
    if (!workflow) throw new NotFoundException("Workflow not found");
    return workflow;
  }

  private async audit(
    resortId: string,
    actorId: string,
    action: string,
    entityId: string,
    afterData: Prisma.InputJsonValue,
  ) {
    return this.prisma.auditLog.create({
      data: {
        resortId,
        actorUserId: actorId,
        action,
        entityType: "automation",
        entityId,
        afterData,
      },
    });
  }
}
