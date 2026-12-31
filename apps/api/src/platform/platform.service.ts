import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, SubscriptionPlan } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../common/database/prisma.service";
import { HealthService } from "../health/health.service";
import { SecretEncryptionService } from "../auth/secret-encryption.service";
import PDFDocument from "pdfkit";

export const PLATFORM_MODULES = [
  "website",
  "cms",
  "website_cms",
  "enquiries",
  "booking_engine",
  "crm",
  "payments",
  "payment_gateway",
  "whatsapp",
  "email_sms",
  "guest_automation",
  "reports",
  "ota_channel_management",
  "ota_channel_manager",
  "guest_portal",
  "housekeeping",
  "maintenance",
  "marketing_automation",
  "advanced_operations",
  "ai_concierge",
  "multi_property",
  "advanced_analytics",
] as const;

export type PlatformModuleCode = (typeof PLATFORM_MODULES)[number];
export type BillingInterval = "monthly" | "annual";
export type PackageType =
  | "website_starter"
  | "resort_professional"
  | "resort_enterprise"
  | "dedicated_deployment"
  | "white_label_ownership";
export type DeploymentModel = "shared" | "dedicated" | "hybrid";

type PlanInput = {
  code?: unknown;
  name?: unknown;
  description?: unknown;
  packageType?: unknown;
  deploymentModel?: unknown;
  modules?: unknown;
  integrations?: unknown;
  serviceLevels?: unknown;
  licenseTerms?: unknown;
  modulePricing?: unknown;
  usageLimits?: unknown;
  implementationFee?: unknown;
  monthlyAmount?: unknown;
  annualAmount?: unknown;
  currency?: unknown;
  trialDays?: unknown;
  status?: unknown;
};

type PlanData = {
  code?: string;
  name?: string;
  description?: string | null;
  packageType?: string;
  deploymentModel?: string;
  modules?: string[];
  integrations?: Prisma.InputJsonValue;
  serviceLevels?: Prisma.InputJsonValue;
  licenseTerms?: Prisma.InputJsonValue;
  modulePricing?: Prisma.InputJsonValue;
  usageLimits?: Prisma.InputJsonValue;
  implementationFee?: Prisma.Decimal;
  monthlyAmount?: Prisma.Decimal | null;
  annualAmount?: Prisma.Decimal | null;
  currency?: string;
  trialDays?: number;
  status?: string;
};

type CreateResortInput = {
  name?: unknown;
  slug?: unknown;
  timezone?: unknown;
  currency?: unknown;
  country?: unknown;
  planCode?: unknown;
  billingInterval?: unknown;
  theme?: unknown;
  branding?: unknown;
  websiteDomain?: unknown;
  businessInformation?: unknown;
  contactInformation?: unknown;
  roomCategories?: unknown;
  roomInventory?: unknown;
  pricing?: unknown;
  facilities?: unknown;
  images?: unknown;
  integrationSettings?: unknown;
};

type UpdateResortInput = {
  name?: unknown;
  slug?: unknown;
  timezone?: unknown;
  currency?: unknown;
  country?: unknown;
};

type SubscriptionWithPlan = Prisma.SubscriptionGetPayload<{ include: { plan: true } }>;

function requiredText(value: unknown, label: string, maximum = 160): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) {
    throw new BadRequestException(`${label} is required and must be at most ${maximum} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maximum = 160): string | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return "";
  if (typeof value !== "string" || value.trim().length > maximum) {
    throw new BadRequestException(`${label} must be at most ${maximum} characters`);
  }
  return value.trim();
}

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException(`${label} must be an object`);
  }
  try {
    JSON.stringify(value);
  } catch {
    throw new BadRequestException(`${label} must contain valid JSON values`);
  }
  return value as Record<string, unknown>;
}

function money(value: unknown, label: string, nullable = false): Prisma.Decimal | null {
  if (nullable && (value === null || value === undefined || value === "")) return null;
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000) {
    throw new BadRequestException(`${label} must be a non-negative amount`);
  }
  return new Prisma.Decimal(amount.toFixed(2));
}

function interval(value: unknown): BillingInterval {
  if (value !== "monthly" && value !== "annual") {
    throw new BadRequestException("Billing interval must be monthly or annual");
  }
  return value;
}

function currencyCode(value: unknown): string {
  const currency = requiredText(value, "Currency", 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new BadRequestException("Currency must be a three-letter code");
  }
  return currency;
}

function countryCode(value: unknown): string | null {
  const country = optionalText(value, "Country", 2);
  if (!country) return null;
  if (!/^[a-z]{2}$/i.test(country)) {
    throw new BadRequestException("Country must be a two-letter code");
  }
  return country.toUpperCase();
}

function addBillingInterval(start: Date, billingInterval: BillingInterval): Date {
  const next = new Date(start);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + (billingInterval === "annual" ? 12 : 1));
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

function asOverrides(value: Prisma.JsonValue): { enable: string[]; disable: string[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { enable: [], disable: [] };
  }
  const candidate = value as { enable?: unknown; disable?: unknown };
  return {
    enable: Array.isArray(candidate.enable)
      ? candidate.enable.filter((item): item is string => typeof item === "string")
      : [],
    disable: Array.isArray(candidate.disable)
      ? candidate.disable.filter((item): item is string => typeof item === "string")
      : [],
  };
}

export function subscriptionIsUsable(
  subscription: SubscriptionWithPlan,
  now = new Date(),
): boolean {
  if (
    subscription.deletedAt ||
    !["active", "trialing"].includes(subscription.status) ||
    (subscription.endsAt && subscription.endsAt <= now) ||
    (subscription.currentPeriodEnd && subscription.currentPeriodEnd <= now) ||
    (subscription.status === "trialing" &&
      (!subscription.trialEndsAt || subscription.trialEndsAt <= now))
  ) {
    return false;
  }
  return true;
}

function effectiveSubscriptionStatus(subscription: {
  status: string;
  endsAt?: Date | null;
  currentPeriodEnd?: Date | null;
  trialEndsAt?: Date | null;
}): string {
  const now = new Date();
  if (
    ["active", "trialing"].includes(subscription.status) &&
    ((subscription.endsAt && subscription.endsAt <= now) ||
      (subscription.currentPeriodEnd && subscription.currentPeriodEnd <= now) ||
      (subscription.status === "trialing" &&
        (!subscription.trialEndsAt || subscription.trialEndsAt <= now)))
  ) {
    return "expired";
  }
  return subscription.status;
}

export function subscriptionHasModule(
  subscription: SubscriptionWithPlan,
  module: string,
  now = new Date(),
): boolean {
  if (!subscriptionIsUsable(subscription, now)) return false;
  const overrides = asOverrides(subscription.moduleOverrides);
  const mappedModules: Record<string, string[]> = {
    website: ["website_cms"],
    cms: ["website_cms"],
    website_cms: ["website", "cms"],
    payments: ["payment_gateway"],
    payment_gateway: ["payments"],
    email_sms: ["guest_automation"],
    ota_channel_management: ["ota_channel_manager"],
    ota_channel_manager: ["ota_channel_management"],
    housekeeping: ["advanced_operations"],
    maintenance: ["advanced_operations"],
    advanced_operations: ["housekeeping", "maintenance"],
    guest_automation: ["marketing_automation"],
    marketing_automation: ["guest_automation"],
    reports: ["advanced_analytics"],
    advanced_analytics: ["reports"],
  };
  if (overrides.disable.includes(module)) return false;
  const candidates = [module, ...(mappedModules[module] ?? [])];
  if (candidates.some((candidate) => overrides.disable.includes(candidate))) return false;
  return candidates.some(
    (candidate) =>
      overrides.enable.includes(candidate) || subscription.plan.modules.includes(candidate),
  );
}

@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly healthService: HealthService,
    private readonly encryption: SecretEncryptionService,
  ) {}

  listPlans() {
    return this.prisma.subscriptionPlan.findMany({
      orderBy: [{ status: "asc" }, { name: "asc" }],
    });
  }

  async createPlan(actorUserId: string, input: PlanInput) {
    const data = this.validatePlanInput(input, true);
    if (!data.code || !data.name) {
      throw new BadRequestException("Plan code and name are required");
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const plan = await tx.subscriptionPlan.create({
          data: { ...data, code: data.code!, name: data.name! },
        });
        await tx.auditLog.create({
          data: {
            actorUserId,
            action: "platform.subscription_plan_created",
            entityType: "subscription_plan",
            entityId: plan.id,
            afterData: {
              code: plan.code,
              name: plan.name,
              modules: plan.modules,
              status: plan.status,
            },
          },
        });
        return plan;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("A plan with this code already exists");
      }
      throw error;
    }
  }

  async updatePlan(actorUserId: string, code: string, input: PlanInput) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code } });
    if (!plan) throw new NotFoundException("Subscription plan not found");
    const data = this.validatePlanInput(input, false);
    if (data.code !== undefined && data.code !== code) {
      throw new BadRequestException("Plan codes cannot be changed after creation");
    }
    const { code: ignoredCode, ...updateData } = data;
    void ignoredCode;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.subscriptionPlan.update({
        where: { id: plan.id },
        data: updateData,
      });
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: "platform.subscription_plan_updated",
          entityType: "subscription_plan",
          entityId: plan.id,
          beforeData: { name: plan.name, modules: plan.modules, status: plan.status },
          afterData: {
            name: updated.name,
            modules: updated.modules,
            status: updated.status,
          },
        },
      });
      return updated;
    });
  }

  async listResorts() {
    const resorts = await this.prisma.resort.findMany({
      where: { deletedAt: null },
      include: {
        domains: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
        websiteSettings: { select: { template: true, branding: true } },
        subscriptions: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { plan: true },
        },
        _count: { select: { staff: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return resorts.map((resort) => ({
      ...resort,
      subscriptions: resort.subscriptions.map((subscription) => ({
        ...subscription,
        status: effectiveSubscriptionStatus(subscription),
      })),
    }));
  }

  async createResort(actorUserId: string, input: CreateResortInput) {
    const name = requiredText(input.name, "Resort name");
    const slug = this.slug(input.slug);
    const planCode = requiredText(input.planCode, "Plan code", 64);
    const billingInterval = interval(input.billingInterval ?? "monthly");
    const timezone = requiredText(input.timezone ?? "UTC", "Time zone", 80);
    const currency = currencyCode(input.currency ?? "USD");
    const country = countryCode(input.country);
    const theme = optionalText(input.theme ?? "coastal-editorial", "Theme", 80)!;
    const branding = input.branding === undefined ? {} : jsonObject(input.branding, "Branding");
    const businessInformation = this.jsonObjectValue(
      input.businessInformation ?? {},
      "Business information",
    );
    const contactInformation = this.jsonObjectValue(
      input.contactInformation ?? {},
      "Contact information",
    );
    const roomCategories = this.jsonArray(input.roomCategories ?? [], "Room categories");
    const roomInventory = this.jsonArray(input.roomInventory ?? [], "Room inventory");
    const pricing = this.jsonArray(input.pricing ?? [], "Pricing");
    const facilities = this.jsonArray(input.facilities ?? [], "Facilities");
    const images = this.jsonArray(input.images ?? [], "Images");
    const rawIntegrationSettings = input.integrationSettings ?? {};
    const integrationSettings = this.secureIntegrationSettings(rawIntegrationSettings);
    const websiteDomain =
      input.websiteDomain === undefined || input.websiteDomain === ""
        ? null
        : this.domain(input.websiteDomain);
    const plan = await this.activePlan(planCode);
    const trialing = plan.trialDays > 0;
    const amount = this.planAmount(plan, billingInterval, trialing);
    const now = new Date();
    const trialEndsAt = trialing
      ? new Date(now.getTime() + plan.trialDays * 24 * 60 * 60 * 1000)
      : null;
    const periodEnd = trialEndsAt ?? addBillingInterval(now, billingInterval);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const resort = await tx.resort.create({
          data: { name, slug, timezone, currency, country, status: "active" },
        });
        await tx.websiteSettings.create({
          data: {
            resortId: resort.id,
            template: theme,
            branding: branding as Prisma.InputJsonValue,
          },
        });
        const subscription = await tx.subscription.create({
          data: {
            resortId: resort.id,
            planCode: plan.code,
            status: trialing ? "trialing" : "active",
            billingInterval,
            currency: plan.currency,
            amount,
            startsAt: now,
            trialEndsAt,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            setupFee: plan.implementationFee ?? new Prisma.Decimal(0),
          },
        });
        await tx.resortProvisioning.create({
          data: {
            resortId: resort.id,
            businessInformation,
            contactInformation,
            roomCategories,
            roomInventory,
            pricing,
            facilities,
            images,
            integrationSettings,
          },
        });
        await this.provisionIntegrationRecords(tx, resort.id, rawIntegrationSettings);
        await tx.resortDeployment.create({
          data: {
            resortId: resort.id,
            model: plan.deploymentModel,
            status: plan.deploymentModel === "shared" ? "ready" : "requested",
            ...(plan.deploymentModel === "shared" ? { provisionedAt: now } : {}),
            configuration: { packageType: plan.packageType },
          },
        });
        if (websiteDomain) {
          await tx.resortDomain.create({
            data: { resortId: resort.id, domain: websiteDomain, status: "pending" },
          });
        }
        if (!trialing) {
          await this.createInvoiceRecord(tx, {
            resortId: resort.id,
            subscriptionId: subscription.id,
            amount,
            currency: plan.currency,
            start: now,
            end: periodEnd,
            actorUserId,
          });
        }
        if (plan.implementationFee && plan.implementationFee.greaterThan(0)) {
          await this.createInvoiceRecord(tx, {
            resortId: resort.id,
            subscriptionId: subscription.id,
            amount: plan.implementationFee,
            currency: plan.currency,
            start: now,
            actorUserId,
            chargeType: "setup",
            description: `${plan.name} implementation fee`,
          });
        }
        await tx.auditLog.create({
          data: {
            actorUserId,
            action: "platform.resort_provisioned",
            entityType: "resort",
            entityId: resort.id,
            afterData: {
              slug,
              planCode,
              billingInterval,
              status: resort.status,
              deploymentModel: plan.deploymentModel,
            },
          },
        });
        return {
          ...resort,
          subscription: { ...subscription, plan },
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("A resort with this slug already exists");
      }
      throw error;
    }
  }

  async updateResort(actorUserId: string, resortId: string, input: UpdateResortInput) {
    await this.requireResort(resortId);
    const data: Prisma.ResortUpdateInput = {};
    if (input.name !== undefined) data.name = requiredText(input.name, "Resort name");
    if (input.slug !== undefined) data.slug = this.slug(input.slug);
    if (input.timezone !== undefined) data.timezone = requiredText(input.timezone, "Time zone", 80);
    if (input.currency !== undefined) {
      data.currency = currencyCode(input.currency);
    }
    if (input.country !== undefined) {
      data.country = countryCode(input.country);
    }
    if (Object.keys(data).length === 0) throw new BadRequestException("No resort fields provided");
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const before = await tx.resort.findUniqueOrThrow({ where: { id: resortId } });
        const after = await tx.resort.update({ where: { id: resortId }, data });
        await tx.auditLog.create({
          data: {
            resortId,
            actorUserId,
            action: "platform.resort_updated",
            entityType: "resort",
            entityId: resortId,
            beforeData: { name: before.name, slug: before.slug, status: before.status },
            afterData: { name: after.name, slug: after.slug, status: after.status },
          },
        });
        return after;
      });
      return updated;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("That resort slug is already in use");
      }
      throw error;
    }
  }

  async setResortStatus(actorUserId: string, resortId: string, status: unknown) {
    if (status !== "active" && status !== "suspended") {
      throw new BadRequestException("Resort status must be active or suspended");
    }
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.resort.findFirst({
        where: { id: resortId, deletedAt: null },
        select: { id: true, status: true },
      });
      if (!before) throw new NotFoundException("Resort not found");
      const after = await tx.resort.update({
        where: { id: resortId },
        data: { status },
      });
      if (status === "suspended") {
        await tx.userSession.updateMany({
          where: { resortId, status: "active" },
          data: { status: "revoked", revokedAt: new Date() },
        });
      }
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId,
          action: `platform.resort_${status}`,
          entityType: "resort",
          entityId: resortId,
          beforeData: { status: before.status },
          afterData: { status },
        },
      });
      return after;
    });
  }

  async addDomain(actorUserId: string, resortId: string, rawDomain: unknown) {
    await this.requireResort(resortId);
    const domain = this.domain(rawDomain);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.resortDomain.create({
          data: { resortId, domain, status: "pending" },
        });
        await tx.auditLog.create({
          data: {
            resortId,
            actorUserId,
            action: "platform.domain_added",
            entityType: "resort_domain",
            entityId: row.id,
            afterData: { domain },
          },
        });
        return row;
      });
      return created;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("This domain is already registered");
      }
      throw error;
    }
  }

  async setDomainStatus(actorUserId: string, resortId: string, domainId: string, status: unknown) {
    if (status !== "pending" && status !== "verified" && status !== "inactive") {
      throw new BadRequestException("Invalid domain status");
    }
    const domain = await this.prisma.resortDomain.findFirst({
      where: { id: domainId, resortId, deletedAt: null },
    });
    if (!domain) throw new NotFoundException("Resort domain not found");
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.resortDomain.update({
        where: { id: domainId },
        data: {
          status,
          verifiedAt: status === "verified" ? (domain.verifiedAt ?? new Date()) : null,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId,
          action: "platform.domain_status_updated",
          entityType: "resort_domain",
          entityId: domainId,
          beforeData: { status: domain.status },
          afterData: { status },
        },
      });
      return row;
    });
    return updated;
  }

  async updateBranding(
    actorUserId: string,
    resortId: string,
    input: { theme?: unknown; branding?: unknown },
  ) {
    await this.requireResort(resortId);
    const data: Prisma.WebsiteSettingsUpdateInput = {};
    if (input.theme !== undefined) data.template = requiredText(input.theme, "Theme", 80);
    if (input.branding !== undefined) {
      data.branding = jsonObject(input.branding, "Branding") as Prisma.InputJsonValue;
    }
    if (Object.keys(data).length === 0)
      throw new BadRequestException("Theme or branding is required");
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.websiteSettings.upsert({
        where: { resortId },
        create: {
          resortId,
          template: typeof input.theme === "string" ? input.theme : "coastal-editorial",
          branding:
            input.branding === undefined
              ? {}
              : (jsonObject(input.branding, "Branding") as Prisma.InputJsonValue),
        },
        update: data,
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId,
          action: "platform.resort_branding_updated",
          entityType: "website_settings",
          entityId: result.id,
          afterData: { template: result.template },
        },
      });
      return result;
    });
  }

  async setModuleOverrides(
    actorUserId: string,
    resortId: string,
    input: { enable?: unknown; disable?: unknown },
  ) {
    const subscription = await this.latestSubscription(resortId);
    if (!subscription) throw new NotFoundException("Resort subscription not found");
    const enable = this.moduleList(input.enable ?? [], "enable");
    const disable = this.moduleList(input.disable ?? [], "disable");
    if (enable.some((item) => disable.includes(item))) {
      throw new BadRequestException("A module cannot be both enabled and disabled");
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          moduleOverrides: { enable, disable },
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId,
          action: "platform.subscription_modules_updated",
          entityType: "subscription",
          entityId: subscription.id,
          afterData: { enable, disable },
        },
      });
      return row;
    });
    return updated;
  }

  async entitlements(resortId: string) {
    const subscription = await this.latestSubscription(resortId);
    if (!subscription || !subscriptionIsUsable(subscription)) {
      throw new ForbiddenException("Resort does not have an active subscription");
    }
    const overrides = asOverrides(subscription.moduleOverrides);
    const modules = new Set(subscription.plan.modules);
    for (const module of overrides.enable) modules.add(module);
    for (const module of overrides.disable) modules.delete(module);
    return {
      resortId,
      subscriptionId: subscription.id,
      status: effectiveSubscriptionStatus(subscription),
      plan: { code: subscription.plan.code, name: subscription.plan.name },
      billingInterval: subscription.billingInterval,
      trialEndsAt: subscription.trialEndsAt,
      currentPeriodEnd: subscription.currentPeriodEnd,
      modules: [...modules].sort(),
      usageLimits: subscription.plan.usageLimits,
      modulePricing: subscription.plan.modulePricing,
    };
  }

  async assertModuleEntitled(resortId: string, moduleCode: PlatformModuleCode): Promise<void> {
    const subscription = await this.latestSubscription(resortId);
    if (!subscription || !subscriptionHasModule(subscription, moduleCode)) {
      throw new ForbiddenException(`The active subscription does not include ${moduleCode}`);
    }
  }

  async assertAiUsageAvailable(resortId: string): Promise<void> {
    const subscription = await this.latestSubscription(resortId);
    if (!subscription || !subscriptionHasModule(subscription, "ai_concierge")) {
      throw new ForbiddenException("The active subscription does not include ai_concierge");
    }
    const limits = subscription.plan.usageLimits;
    if (!limits || typeof limits !== "object" || Array.isArray(limits)) return;
    const limit = (limits as Record<string, unknown>).aiResponsesPerMonth;
    if (limit === undefined) return;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0) {
      throw new BadRequestException("The configured AI response limit is invalid");
    }
    const used = await this.prisma.aiConciergeUsage.count({
      where: {
        resortId,
        createdAt: { gte: this.startOfUtcMonth() },
      },
    });
    if (used >= limit) {
      throw new HttpException("The resort has reached its monthly AI response limit", 429);
    }
  }

  async listSubscriptions() {
    const subscriptions = await this.prisma.subscription.findMany({
      where: { deletedAt: null },
      include: {
        resort: { select: { id: true, name: true, slug: true, status: true } },
        plan: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return subscriptions.map((subscription) => ({
      ...subscription,
      status: effectiveSubscriptionStatus(subscription),
    }));
  }

  async listDeployments() {
    return this.prisma.resortDeployment.findMany({
      include: { resort: { select: { id: true, name: true, slug: true, status: true } } },
      orderBy: { updatedAt: "desc" },
    });
  }

  async integrationMonitoring() {
    const [provisioned, otaConnections] = await Promise.all([
      this.prisma.resortProvisioning.findMany({
        select: {
          resortId: true,
          integrationSettings: true,
          resort: { select: { name: true, slug: true } },
        },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.oTAConnection.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          resortId: true,
          name: true,
          status: true,
          credentialsEncrypted: true,
          updatedAt: true,
          resort: { select: { name: true, slug: true } },
          channel: { select: { name: true } },
        },
        orderBy: { updatedAt: "desc" },
      }),
    ]);
    const configured = provisioned.flatMap((row) =>
      Object.entries(this.publicIntegrationSettings(row.integrationSettings)).map(
        ([integration, status]) => ({
          resortId: row.resortId,
          resort: row.resort,
          integration,
          status: status.configured ? "configured" : "not_configured",
          credentialsConfigured: status.credentialsConfigured ?? false,
          updatedAt: null,
        }),
      ),
    );
    const ota = otaConnections.map((connection) => ({
      resortId: connection.resortId,
      resort: connection.resort,
      integration: `${connection.channel.name} · ${connection.name}`,
      status: connection.status,
      credentialsConfigured: Boolean(connection.credentialsEncrypted),
      updatedAt: connection.updatedAt,
    }));
    return [...configured, ...ota];
  }

  async updateDeployment(
    actorUserId: string,
    deploymentId: string,
    input: {
      status?: unknown;
      region?: unknown;
      dataRegion?: unknown;
      appEndpoint?: unknown;
      databaseRef?: unknown;
      configuration?: unknown;
    },
  ) {
    const deployment = await this.prisma.resortDeployment.findUnique({
      where: { id: deploymentId },
    });
    if (!deployment) throw new NotFoundException("Deployment not found");
    const statuses = ["requested", "provisioning", "ready", "failed", "decommissioned"];
    if (input.status !== undefined && !statuses.includes(String(input.status))) {
      throw new BadRequestException("Invalid deployment status");
    }
    const data: Prisma.ResortDeploymentUpdateInput = {};
    if (input.status !== undefined) data.status = String(input.status);
    if (input.region !== undefined) data.region = optionalText(input.region, "Region", 120) || null;
    if (input.dataRegion !== undefined) {
      data.dataRegion = optionalText(input.dataRegion, "Data region", 120) || null;
    }
    if (input.appEndpoint !== undefined) {
      const endpoint = optionalText(input.appEndpoint, "Application endpoint", 500);
      if (endpoint && !/^https:\/\/[^/]+(?:\/.*)?$/i.test(endpoint)) {
        throw new BadRequestException("Application endpoint must use HTTPS");
      }
      data.appEndpoint = endpoint || null;
    }
    if (input.databaseRef !== undefined) {
      data.databaseRef = optionalText(input.databaseRef, "Database reference", 500) || null;
    }
    if (input.configuration !== undefined) {
      data.configuration = this.jsonValue(input.configuration, "Deployment configuration");
    }
    if (!Object.keys(data).length) throw new BadRequestException("No deployment fields provided");
    if (
      input.status === "ready" &&
      deployment.model !== "shared" &&
      !(data.appEndpoint ?? deployment.appEndpoint)
    ) {
      throw new BadRequestException("A verified application endpoint is required to mark ready");
    }
    if (input.status === "ready") data.provisionedAt = deployment.provisionedAt ?? new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.resortDeployment.update({ where: { id: deploymentId }, data });
      await tx.auditLog.create({
        data: {
          resortId: deployment.resortId,
          actorUserId,
          action: "platform.deployment_updated",
          entityType: "resort_deployment",
          entityId: deploymentId,
          beforeData: { status: deployment.status, model: deployment.model },
          afterData: { status: row.status, model: row.model },
        },
      });
      return row;
    });
    return updated;
  }

  async listCustomerRequests() {
    return this.prisma.resortCustomerRequest.findMany({
      include: { resort: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 500,
    });
  }

  async updateCustomerRequest(
    actorUserId: string,
    requestId: string,
    input: { status?: unknown; adminResponse?: unknown },
  ) {
    const request = await this.prisma.resortCustomerRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) throw new NotFoundException("Customer request not found");
    const statuses = ["open", "in_progress", "waiting_customer", "completed", "declined"];
    if (input.status !== undefined && !statuses.includes(String(input.status))) {
      throw new BadRequestException("Invalid customer request status");
    }
    const data: Prisma.ResortCustomerRequestUpdateInput = {};
    if (input.status !== undefined) {
      data.status = String(input.status);
      data.resolvedAt = ["completed", "declined"].includes(String(input.status))
        ? new Date()
        : null;
    }
    if (input.adminResponse !== undefined) {
      data.adminResponse = optionalText(input.adminResponse, "Response", 2000) || null;
    }
    if (!Object.keys(data).length) throw new BadRequestException("No request fields provided");
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.resortCustomerRequest.update({
        where: { id: requestId },
        data,
      });
      await tx.auditLog.create({
        data: {
          resortId: request.resortId,
          actorUserId,
          action: "platform.customer_request_updated",
          entityType: "resort_customer_request",
          entityId: requestId,
          beforeData: { status: request.status },
          afterData: { status: updated.status },
        },
      });
      return updated;
    });
  }

  async createCustomCharge(
    actorUserId: string,
    subscriptionId: string,
    input: { chargeType?: unknown; description?: unknown; amount?: unknown },
  ) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, deletedAt: null },
    });
    if (!subscription) throw new NotFoundException("Subscription not found");
    if (["suspended", "canceled", "expired"].includes(subscription.status)) {
      throw new BadRequestException("Inactive subscriptions cannot receive charges");
    }
    const chargeType = input.chargeType;
    if (!["setup", "addon", "custom_development"].includes(String(chargeType))) {
      throw new BadRequestException("Charge type must be setup, addon or custom_development");
    }
    const amount = money(input.amount, "Charge amount")!;
    if (amount.isZero()) throw new BadRequestException("Charge amount must be greater than zero");
    const description = requiredText(input.description, "Charge description", 500);
    return this.prisma.$transaction(async (tx) => {
      const invoice = await this.createInvoiceRecord(tx, {
        resortId: subscription.resortId,
        subscriptionId,
        amount,
        currency: subscription.currency,
        start: new Date(),
        actorUserId,
        chargeType: String(chargeType),
        description,
      });
      await tx.auditLog.create({
        data: {
          resortId: subscription.resortId,
          actorUserId,
          action: `platform.${String(chargeType)}_charge_created`,
          entityType: "subscription_invoice",
          entityId: invoice.id,
          afterData: { invoiceNumber: invoice.invoiceNumber, amount: amount.toString() },
        },
      });
      return invoice;
    });
  }

  async resortSubscription(resortId: string) {
    const [subscription, invoices, deployment, provisioning, requests] = await Promise.all([
      this.prisma.subscription.findFirst({
        where: { resortId, deletedAt: null },
        include: { plan: true },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.subscriptionInvoice.findMany({
        where: { resortId },
        select: {
          id: true,
          invoiceNumber: true,
          amount: true,
          currency: true,
          status: true,
          issuedAt: true,
          dueAt: true,
          paidAt: true,
          paymentReference: true,
          chargeType: true,
          description: true,
        },
        orderBy: { issuedAt: "desc" },
        take: 100,
      }),
      this.prisma.resortDeployment.findUnique({
        where: { resortId },
        select: {
          model: true,
          status: true,
          region: true,
          dataRegion: true,
          appEndpoint: true,
          provisionedAt: true,
        },
      }),
      this.prisma.resortProvisioning.findUnique({
        where: { resortId },
        select: { integrationSettings: true },
      }),
      this.prisma.resortCustomerRequest.findMany({
        where: { resortId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);
    return {
      subscription: subscription
        ? { ...subscription, status: effectiveSubscriptionStatus(subscription) }
        : null,
      invoices,
      deployment,
      integrations: this.publicIntegrationSettings(provisioning?.integrationSettings),
      requests,
    };
  }

  async submitCustomerRequest(
    resortId: string,
    requestedById: string,
    input: { requestType?: unknown; subject?: unknown; details?: unknown },
  ) {
    const requestTypes = ["support", "module", "customization", "addon", "renewal"];
    if (!requestTypes.includes(String(input.requestType))) {
      throw new BadRequestException("Request type must be support, module, customization or addon");
    }
    const subject = requiredText(input.subject, "Subject", 160);
    const details = this.jsonValue(input.details ?? {}, "Request details");
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.resortCustomerRequest.create({
        data: {
          resortId,
          requestedById,
          requestType: String(input.requestType),
          subject,
          details,
        },
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId: requestedById,
          action: `resort.customer_${String(input.requestType)}_requested`,
          entityType: "resort_customer_request",
          entityId: request.id,
          afterData: { subject },
        },
      });
      return request;
    });
  }

  async downloadResortInvoice(resortId: string, invoiceId: string): Promise<Buffer> {
    const invoice = await this.prisma.subscriptionInvoice.findFirst({
      where: { id: invoiceId, resortId },
      include: {
        resort: { select: { name: true, slug: true } },
        subscription: { select: { planCode: true, billingInterval: true } },
      },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    const document = new PDFDocument({ size: "A4", margin: 48 });
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    const result = new Promise<Buffer>((resolve, reject) => {
      document.once("end", () => resolve(Buffer.concat(chunks)));
      document.once("error", reject);
    });
    document.fontSize(20).text("Castouri ResortOS invoice");
    document.moveDown();
    document.fontSize(11);
    document.text(`Invoice: ${invoice.invoiceNumber}`);
    document.text(`Customer: ${invoice.resort.name} (${invoice.resort.slug})`);
    document.text(
      `Package: ${invoice.subscription.planCode} · ${invoice.subscription.billingInterval}`,
    );
    document.text(`Charge: ${invoice.description ?? invoice.chargeType}`);
    document.text(`Issued: ${invoice.issuedAt.toISOString().slice(0, 10)}`);
    document.text(`Due: ${invoice.dueAt?.toISOString().slice(0, 10) ?? "—"}`);
    document.text(`Status: ${invoice.status}`);
    document.moveDown();
    document.fontSize(16).text(`Total: ${invoice.currency} ${invoice.amount.toFixed(2)}`);
    document.end();
    return result;
  }

  async changeSubscription(
    actorUserId: string,
    resortId: string,
    input: { planCode?: unknown; billingInterval?: unknown },
  ) {
    await this.requireResort(resortId);
    const plan = await this.activePlan(requiredText(input.planCode, "Plan code", 64));
    const billingInterval = interval(input.billingInterval);
    const amount = this.planAmount(plan, billingInterval, false);
    const now = new Date();
    const periodEnd = addBillingInterval(now, billingInterval);
    return this.prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: {
          resortId,
          deletedAt: null,
          status: { in: ["active", "trialing", "past_due"] },
        },
        data: { status: "canceled", canceledAt: now },
      });
      const subscription = await tx.subscription.create({
        data: {
          resortId,
          planCode: plan.code,
          status: "active",
          billingInterval,
          currency: plan.currency,
          amount,
          startsAt: now,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
      });
      const invoice = await this.createInvoiceRecord(tx, {
        resortId,
        subscriptionId: subscription.id,
        amount,
        currency: plan.currency,
        start: now,
        end: periodEnd,
        actorUserId,
      });
      await tx.auditLog.create({
        data: {
          resortId,
          actorUserId,
          action: "platform.subscription_changed",
          entityType: "subscription",
          entityId: subscription.id,
          afterData: { planCode: plan.code, billingInterval, amount: amount.toString() },
        },
      });
      return { ...subscription, plan, invoice };
    });
  }

  async setSubscriptionStatus(actorUserId: string, subscriptionId: string, status: unknown) {
    const allowed = ["active", "suspended", "canceled", "expired", "past_due", "trialing"];
    if (typeof status !== "string" || !allowed.includes(status)) {
      throw new BadRequestException("Invalid subscription status");
    }
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, deletedAt: null },
      include: { plan: true },
    });
    if (!subscription) throw new NotFoundException("Subscription not found");
    const now = new Date();
    if (status === "trialing" && (!subscription.trialEndsAt || subscription.trialEndsAt <= now)) {
      throw new BadRequestException("A valid future trial end date is required");
    }
    const activatedFromTrial = status === "active" && subscription.status === "trialing";
    const activatedAmount = activatedFromTrial
      ? this.planAmount(subscription.plan, interval(subscription.billingInterval), false)
      : undefined;
    if (
      status === "active" &&
      !activatedFromTrial &&
      subscription.currentPeriodEnd &&
      subscription.currentPeriodEnd <= now
    ) {
      throw new BadRequestException(
        "Issue and settle a renewal invoice before reactivating this subscription",
      );
    }
    const periodEnd = activatedFromTrial
      ? addBillingInterval(now, interval(subscription.billingInterval))
      : undefined;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.subscription.update({
        where: { id: subscriptionId },
        data: {
          status,
          ...(activatedFromTrial
            ? {
                amount: activatedAmount,
                trialEndsAt: null,
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
              }
            : {}),
          canceledAt: status === "canceled" ? new Date() : subscription.canceledAt,
        },
      });
      if (status === "suspended" || status === "expired" || status === "canceled") {
        await tx.userSession.updateMany({
          where: { resortId: subscription.resortId, status: "active" },
          data: { status: "revoked", revokedAt: new Date() },
        });
      }
      await tx.auditLog.create({
        data: {
          resortId: subscription.resortId,
          actorUserId,
          action: `platform.subscription_${status}`,
          entityType: "subscription",
          entityId: subscriptionId,
          beforeData: { status: subscription.status },
          afterData: { status },
        },
      });
      if (activatedFromTrial && activatedAmount && periodEnd) {
        const invoice = await this.createInvoiceRecord(tx, {
          resortId: subscription.resortId,
          subscriptionId,
          amount: activatedAmount,
          currency: subscription.plan.currency,
          start: now,
          end: periodEnd,
          actorUserId,
        });
        return { ...row, invoice };
      }
      return row;
    });
    return updated;
  }

  async listInvoices(resortId?: string) {
    return this.prisma.subscriptionInvoice.findMany({
      where: resortId ? { resortId } : undefined,
      include: {
        resort: { select: { id: true, name: true, slug: true } },
        subscription: { select: { planCode: true, billingInterval: true } },
      },
      orderBy: { issuedAt: "desc" },
      take: 500,
    });
  }

  async createInvoice(actorUserId: string, subscriptionId: string) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, deletedAt: null },
    });
    if (!subscription) throw new NotFoundException("Subscription not found");
    if (["suspended", "canceled"].includes(subscription.status)) {
      throw new BadRequestException("Suspended or canceled subscriptions cannot be invoiced");
    }
    const periodStart = subscription.currentPeriodEnd ?? new Date();
    const periodEnd = addBillingInterval(periodStart, interval(subscription.billingInterval));
    return this.prisma.$transaction(async (tx) => {
      const invoice = await this.createInvoiceRecord(tx, {
        resortId: subscription.resortId,
        subscriptionId,
        amount: subscription.amount,
        currency: subscription.currency,
        start: periodStart,
        end: periodEnd,
        actorUserId,
      });
      await tx.auditLog.create({
        data: {
          resortId: subscription.resortId,
          actorUserId,
          action: "platform.invoice_created",
          entityType: "subscription_invoice",
          entityId: invoice.id,
          afterData: { invoiceNumber: invoice.invoiceNumber, amount: invoice.amount.toString() },
        },
      });
      return invoice;
    });
  }

  async updateInvoiceStatus(
    actorUserId: string,
    invoiceId: string,
    input: { status?: unknown; paymentReference?: unknown },
  ) {
    const allowedStatuses = ["open", "paid", "void", "overdue"] as const;
    const status = input.status;
    if (
      typeof status !== "string" ||
      !allowedStatuses.includes(status as (typeof allowedStatuses)[number])
    ) {
      throw new BadRequestException("Invoice status must be open, paid, void or overdue");
    }
    const invoice = await this.prisma.subscriptionInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        subscription: {
          select: {
            id: true,
            status: true,
            billingInterval: true,
            currentPeriodEnd: true,
          },
        },
      },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    const paymentReference =
      status === "paid" ? requiredText(input.paymentReference, "Payment reference", 200) : null;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.subscriptionInvoice.update({
        where: { id: invoiceId },
        data: {
          status,
          paidAt: status === "paid" ? new Date() : null,
          paymentReference,
        },
      });
      if (status === "paid" && !["suspended", "canceled"].includes(invoice.subscription.status)) {
        const now = new Date();
        const futurePeriodEnd =
          invoice.billingPeriodEnd && invoice.billingPeriodEnd > now
            ? invoice.billingPeriodEnd
            : null;
        const billingPeriodStart =
          futurePeriodEnd && invoice.billingPeriodStart && invoice.billingPeriodStart > now
            ? invoice.billingPeriodStart
            : now;
        await tx.subscription.update({
          where: { id: invoice.subscription.id },
          data: {
            status: "active",
            amount: invoice.amount,
            currency: invoice.currency,
            currentPeriodStart: billingPeriodStart,
            currentPeriodEnd:
              futurePeriodEnd ??
              addBillingInterval(now, interval(invoice.subscription.billingInterval)),
            trialEndsAt: null,
            endsAt: null,
            canceledAt: null,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          resortId: invoice.resortId,
          actorUserId,
          action: `platform.invoice_${String(status)}`,
          entityType: "subscription_invoice",
          entityId: invoiceId,
          beforeData: { status: invoice.status },
          afterData: { status, paymentReference },
        },
      });
      return updated;
    });
  }

  async overview() {
    const [
      totalResorts,
      activeResorts,
      suspendedResorts,
      activeSubscriptions,
      trialingSubscriptions,
      subscriptions,
      aiUsage,
      automationRuns,
      otaConnections,
      revenueYtd,
    ] = await Promise.all([
      this.prisma.resort.count({ where: { deletedAt: null } }),
      this.prisma.resort.count({ where: { deletedAt: null, status: "active" } }),
      this.prisma.resort.count({ where: { deletedAt: null, status: "suspended" } }),
      this.prisma.subscription.count({ where: { deletedAt: null, status: "active" } }),
      this.prisma.subscription.count({ where: { deletedAt: null, status: "trialing" } }),
      this.prisma.subscription.findMany({
        where: { deletedAt: null, status: "active" },
        select: { amount: true, billingInterval: true, currency: true },
      }),
      this.prisma.aiConciergeUsage.aggregate({
        _sum: { inputTokens: true, outputTokens: true, estimatedCost: true },
        _count: { _all: true },
        where: { createdAt: { gte: this.startOfUtcMonth() } },
      }),
      this.prisma.automationLog.count({
        where: { createdAt: { gte: this.startOfUtcMonth() } },
      }),
      this.prisma.oTAConnection.count({ where: { deletedAt: null } }),
      this.prisma.subscriptionInvoice.groupBy({
        by: ["currency"],
        _sum: { amount: true },
        where: {
          status: "paid",
          paidAt: { gte: new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1)) },
        },
      }),
    ]);
    const mrrByCurrency = new Map<string, number>();
    for (const subscription of subscriptions) {
      const value = Number(subscription.amount);
      const monthly = subscription.billingInterval === "annual" ? value / 12 : value;
      mrrByCurrency.set(
        subscription.currency,
        (mrrByCurrency.get(subscription.currency) ?? 0) + monthly,
      );
    }
    return {
      resorts: { total: totalResorts, active: activeResorts, suspended: suspendedResorts },
      subscriptions: { active: activeSubscriptions, trialing: trialingSubscriptions },
      mrrByCurrency: [...mrrByCurrency].map(([currency, amount]) => ({
        currency,
        amount: Number(amount.toFixed(2)),
      })),
      revenueYtdByCurrency: revenueYtd.map((row) => ({
        currency: row.currency,
        amount: Number((row._sum.amount ?? new Prisma.Decimal(0)).toFixed(2)),
      })),
      usageThisMonth: {
        aiResponses: aiUsage._count._all,
        aiInputTokens: aiUsage._sum.inputTokens ?? 0,
        aiOutputTokens: aiUsage._sum.outputTokens ?? 0,
        estimatedAiCost: aiUsage._sum.estimatedCost?.toString() ?? "0",
        automationRuns,
        otaConnections,
      },
    };
  }

  health() {
    return this.healthService.getReadiness();
  }

  async usage() {
    const [aiUsage, automation, ota] = await Promise.all([
      this.prisma.aiConciergeUsage.groupBy({
        by: ["resortId"],
        _sum: { inputTokens: true, outputTokens: true, estimatedCost: true },
        _count: { _all: true },
        where: { createdAt: { gte: this.startOfUtcMonth() } },
      }),
      this.prisma.automationLog.groupBy({
        by: ["resortId"],
        _count: { _all: true },
        where: { createdAt: { gte: this.startOfUtcMonth() } },
      }),
      this.prisma.oTAConnection.groupBy({
        by: ["resortId"],
        _count: { _all: true },
        where: { deletedAt: null },
      }),
    ]);
    const resorts = await this.prisma.resort.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, slug: true },
      orderBy: { name: "asc" },
    });
    return resorts.map((resort) => {
      const ai = aiUsage.find((row) => row.resortId === resort.id);
      const automationRows = automation.find((row) => row.resortId === resort.id);
      const otaRows = ota.find((row) => row.resortId === resort.id);
      return {
        ...resort,
        ai: {
          conversations: ai?._count._all ?? 0,
          inputTokens: ai?._sum.inputTokens ?? 0,
          outputTokens: ai?._sum.outputTokens ?? 0,
          estimatedCost: ai?._sum.estimatedCost?.toString() ?? "0",
        },
        automationRuns: automationRows?._count._all ?? 0,
        otaConnections: otaRows?._count._all ?? 0,
      };
    });
  }

  async auditLogs(query: {
    page?: unknown;
    pageSize?: unknown;
    resortId?: unknown;
    action?: unknown;
  }) {
    const page = this.positiveInteger(query.page ?? 1, "page", 1_000_000);
    const pageSize = this.positiveInteger(query.pageSize ?? 50, "pageSize", 100);
    const resortId = optionalText(query.resortId, "Resort ID", 80);
    const action = optionalText(query.action, "Action", 120);
    const where: Prisma.AuditLogWhereInput = {
      ...(resortId ? { resortId } : {}),
      ...(action ? { action: { contains: action, mode: "insensitive" } } : {}),
    };
    const [total, entries] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          resortId: true,
          actorUserId: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
          resort: { select: { name: true, slug: true } },
          actorUser: { select: { email: true, displayName: true } },
        },
      }),
    ]);
    return { page, pageSize, total, entries };
  }

  async platformSettings() {
    const rows = await this.prisma.platformSetting.findMany({
      where: { scope: "platform", resortId: null },
      select: { key: true, value: true, updatedAt: true },
      orderBy: { key: "asc" },
    });
    return Object.fromEntries(rows.map((row) => [row.key, row]));
  }

  async updatePlatformSettings(actorUserId: string, input: unknown) {
    const settings = jsonObject(input, "Settings");
    if (!Object.keys(settings).length || Object.keys(settings).length > 30) {
      throw new BadRequestException("Provide between 1 and 30 platform settings");
    }
    const entries = Object.entries(settings).map(([key, value]) => {
      if (!/^[a-z][a-z0-9_.-]{1,79}$/.test(key)) {
        throw new BadRequestException(`Invalid platform setting key: ${key}`);
      }
      const jsonValue = JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
      return { key, value: jsonValue };
    });
    return this.prisma.$transaction(async (tx) => {
      const updated: Array<{ id: string; key: string; value: Prisma.InputJsonValue }> = [];
      for (const entry of entries) {
        const existing = await tx.platformSetting.findFirst({
          where: { scope: "platform", resortId: null, key: entry.key },
          select: { id: true },
        });
        const row = existing
          ? await tx.platformSetting.update({
              where: { id: existing.id },
              data: { value: entry.value },
            })
          : await tx.platformSetting.create({
              data: { scope: "platform", key: entry.key, value: entry.value },
            });
        updated.push({ id: row.id, key: row.key, value: row.value as Prisma.InputJsonValue });
        await tx.auditLog.create({
          data: {
            actorUserId,
            action: "platform.setting_updated",
            entityType: "platform_setting",
            entityId: row.id,
            afterData: { key: row.key },
          },
        });
      }
      return updated.map(({ key, value }) => ({ key, value }));
    });
  }

  async setPlatformUserStatus(actorUserId: string, userId: string, status: unknown) {
    if (status !== "active" && status !== "inactive") {
      throw new BadRequestException("User status must be active or inactive");
    }
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: {
          id: true,
          status: true,
          platformRoles: {
            where: { status: "active", role: { code: "super_admin", status: "active" } },
            select: { id: true },
          },
        },
      });
      if (!target) throw new NotFoundException("Platform user not found");
      if (target.platformRoles.length && status === "inactive") {
        const activeAdmins = await tx.platformUserRole.count({
          where: {
            status: "active",
            role: { code: "super_admin", status: "active" },
            user: { status: "active" },
          },
        });
        if (activeAdmins <= 1) {
          throw new ForbiddenException("The last active Super Admin cannot be deactivated");
        }
      }
      const updated = await tx.user.update({
        where: { id: userId },
        data: { status },
        select: { id: true, email: true, displayName: true, status: true },
      });
      if (status === "inactive") {
        await tx.userSession.updateMany({
          where: { userId, status: "active" },
          data: { status: "revoked", revokedAt: new Date() },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: `platform.user_${status}`,
          entityType: "user",
          entityId: userId,
          beforeData: { status: target.status },
          afterData: { status },
        },
      });
      return updated;
    });
  }

  private validatePlanInput(input: PlanInput, creating: boolean): PlanData {
    const data: PlanData = {};
    if (creating || input.code !== undefined) {
      const code = requiredText(input.code, "Plan code", 48).toLowerCase();
      if (!/^[a-z][a-z0-9_-]*$/.test(code)) {
        throw new BadRequestException("Plan code must use lowercase letters, numbers, _ or -");
      }
      data.code = code;
    }
    if (creating || input.name !== undefined) data.name = requiredText(input.name, "Plan name");
    if (input.description !== undefined)
      data.description = optionalText(input.description, "Description", 1000) || null;
    if (creating || input.packageType !== undefined) {
      const packageType = input.packageType ?? "resort_professional";
      const packageTypes: PackageType[] = [
        "website_starter",
        "resort_professional",
        "resort_enterprise",
        "dedicated_deployment",
        "white_label_ownership",
      ];
      if (typeof packageType !== "string" || !packageTypes.includes(packageType as PackageType)) {
        throw new BadRequestException("Invalid package type");
      }
      data.packageType = packageType;
    }
    if (creating || input.deploymentModel !== undefined) {
      const deploymentModel = input.deploymentModel ?? "shared";
      if (!["shared", "dedicated", "hybrid"].includes(String(deploymentModel))) {
        throw new BadRequestException("Deployment model must be shared, dedicated or hybrid");
      }
      data.deploymentModel = String(deploymentModel);
    }
    if (creating || input.modules !== undefined) {
      data.modules = this.moduleList(input.modules, "plan");
    }
    for (const [field, label] of [
      ["integrations", "Integrations"],
      ["serviceLevels", "Service levels"],
      ["licenseTerms", "License terms"],
    ] as const) {
      if (input[field] !== undefined) {
        data[field] = this.jsonValue(input[field], label);
        if (!data[field] || typeof data[field] !== "object" || Array.isArray(data[field])) {
          throw new BadRequestException(`${label} must be an object`);
        }
      } else if (creating) {
        data[field] = {};
      }
    }
    if (input.modulePricing !== undefined) {
      data.modulePricing = jsonObject(
        input.modulePricing,
        "Module pricing",
      ) as Prisma.InputJsonValue;
    }
    if (input.usageLimits !== undefined) {
      const limits = jsonObject(input.usageLimits, "Usage limits");
      for (const [key, value] of Object.entries(limits)) {
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
          throw new BadRequestException(`Usage limit "${key}" must be a non-negative integer`);
        }
      }
      data.usageLimits = limits as Prisma.InputJsonValue;
    }
    if (creating || input.monthlyAmount !== undefined) {
      data.monthlyAmount = money(input.monthlyAmount, "Monthly price", true);
    }
    if (creating || input.annualAmount !== undefined) {
      data.annualAmount = money(input.annualAmount, "Annual price", true);
    }
    if (creating || input.implementationFee !== undefined) {
      data.implementationFee = money(input.implementationFee ?? 0, "Implementation fee")!;
    }
    if (creating || input.currency !== undefined) {
      data.currency = requiredText(input.currency ?? "USD", "Currency", 3).toUpperCase();
    }
    if (creating || input.trialDays !== undefined) {
      const trialDays = input.trialDays ?? 0;
      if (
        typeof trialDays !== "number" ||
        !Number.isInteger(trialDays) ||
        trialDays < 0 ||
        trialDays > 365
      ) {
        throw new BadRequestException("Trial days must be an integer between 0 and 365");
      }
      data.trialDays = trialDays;
    }
    if (input.status !== undefined) {
      if (input.status !== "active" && input.status !== "inactive") {
        throw new BadRequestException("Plan status must be active or inactive");
      }
      data.status = input.status;
    } else if (creating) {
      data.status = "active";
    }
    return data;
  }

  private moduleList(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      throw new BadRequestException(`${label} modules must be an array of module codes`);
    }
    const values = [...new Set(value as string[])];
    const invalid = values.find((item) => !PLATFORM_MODULES.includes(item as PlatformModuleCode));
    if (invalid) throw new BadRequestException(`Unknown module code: ${invalid}`);
    return values;
  }

  private async activePlan(code: string): Promise<SubscriptionPlan> {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code } });
    if (!plan || plan.status !== "active") {
      throw new BadRequestException("An active subscription plan is required");
    }
    return plan;
  }

  private planAmount(
    plan: SubscriptionPlan,
    billingInterval: BillingInterval,
    trialing: boolean,
  ): Prisma.Decimal {
    const amount = billingInterval === "annual" ? plan.annualAmount : plan.monthlyAmount;
    if (trialing) return new Prisma.Decimal(0);
    if (amount === null) {
      throw new BadRequestException(
        `Configure the ${billingInterval} price for ${plan.name} before activating a paid subscription`,
      );
    }
    return amount;
  }

  private async latestSubscription(resortId: string): Promise<SubscriptionWithPlan | null> {
    return this.prisma.subscription.findFirst({
      where: { resortId, deletedAt: null },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    });
  }

  private async requireResort(resortId: string) {
    const resort = await this.prisma.resort.findFirst({
      where: { id: resortId, deletedAt: null },
    });
    if (!resort) throw new NotFoundException("Resort not found");
    return resort;
  }

  private slug(value: unknown): string {
    const slug = requiredText(value, "Slug", 80).toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      throw new BadRequestException(
        "Slug must contain lowercase letters, numbers and single hyphens",
      );
    }
    return slug;
  }

  private positiveInteger(value: unknown, label: string, maximum: number): number {
    const number = typeof value === "number" ? value : Number(value);
    if (!Number.isInteger(number) || number < 1 || number > maximum) {
      throw new BadRequestException(`${label} must be between 1 and ${maximum}`);
    }
    return number;
  }

  private startOfUtcMonth(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }

  private async createInvoiceRecord(
    tx: Prisma.TransactionClient,
    input: {
      resortId: string;
      subscriptionId: string;
      amount: Prisma.Decimal;
      currency: string;
      start: Date;
      end?: Date;
      actorUserId?: string;
      chargeType?: string;
      description?: string;
    },
  ) {
    const now = new Date();
    const invoiceNumber = `CR-${now.toISOString().slice(0, 10).replaceAll("-", "")}-${randomUUID().slice(0, 8).toUpperCase()}`;
    return tx.subscriptionInvoice.create({
      data: {
        resortId: input.resortId,
        subscriptionId: input.subscriptionId,
        invoiceNumber,
        amount: input.amount,
        currency: input.currency,
        status: "open",
        billingPeriodStart: input.start,
        billingPeriodEnd: input.end,
        dueAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
        createdByUserId: input.actorUserId,
        chargeType: input.chargeType ?? "subscription",
        description: input.description ?? null,
      },
    });
  }

  private jsonValue(value: unknown, label: string): Prisma.InputJsonValue {
    try {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) throw new Error("Not serializable");
      return JSON.parse(serialized) as Prisma.InputJsonValue;
    } catch {
      throw new BadRequestException(`${label} must contain valid JSON values`);
    }
  }

  private jsonObjectValue(value: unknown, label: string): Prisma.InputJsonObject {
    const result = this.jsonValue(value, label);
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new BadRequestException(`${label} must be an object`);
    }
    return result as Prisma.InputJsonObject;
  }

  private jsonArray(value: unknown, label: string): Prisma.InputJsonArray {
    const result = this.jsonValue(value, label);
    if (!Array.isArray(result)) throw new BadRequestException(`${label} must be an array`);
    return result as Prisma.InputJsonArray;
  }

  private domain(value: unknown): string {
    const domain = requiredText(value, "Domain", 253).toLowerCase();
    const labels = domain.split(".");
    if (
      labels.length < 2 ||
      labels.some((label) => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
    ) {
      throw new BadRequestException("Enter a valid hostname without a scheme or path");
    }
    return domain;
  }

  private secureIntegrationSettings(value: unknown): Prisma.InputJsonValue {
    const integrations = jsonObject(value, "Integration settings");
    const result: Record<string, unknown> = {};
    for (const [name, rawConfig] of Object.entries(integrations)) {
      const config = jsonObject(rawConfig, `${name} integration`);
      const secrets: Record<string, string> = {};
      const extractSecrets = (current: unknown, path: string): unknown => {
        if (Array.isArray(current)) {
          return current.map((item, index) => extractSecrets(item, `${path}[${index}]`));
        }
        if (!current || typeof current !== "object") return current;
        const safe: Record<string, unknown> = {};
        for (const [key, configValue] of Object.entries(current)) {
          const secretPath = path ? `${path}.${key}` : key;
          if (/(secret|token|password|api.?key|credential|private.?key|access.?key)/i.test(key)) {
            if (typeof configValue === "string" && configValue) {
              secrets[secretPath] = configValue;
            } else if (configValue && typeof configValue === "object") {
              secrets[secretPath] = JSON.stringify(configValue);
            } else {
              throw new BadRequestException(`${name}.${secretPath} must contain a credential`);
            }
          } else {
            safe[key] = extractSecrets(configValue, secretPath);
          }
        }
        return safe;
      };
      const settings = extractSecrets(config, "") as Record<string, unknown>;
      let credentialsEncrypted: string | null = null;
      if (Object.keys(secrets).length) {
        const serializedSecrets = JSON.stringify(secrets);
        const integrationName = name.toLowerCase();
        credentialsEncrypted = integrationName.includes("payment")
          ? this.encryption.encryptPaymentSecret(serializedSecrets)
          : integrationName.includes("whatsapp") || integrationName.includes("communication")
            ? this.encryption.encryptCommunicationSecret(serializedSecrets)
            : integrationName.includes("ota")
              ? this.encryption.encryptOtaSecret(serializedSecrets)
              : null;
        if (!credentialsEncrypted) {
          throw new BadRequestException(`Secret-bearing integration "${name}" is not supported`);
        }
      }
      result[name] = {
        settings: this.jsonValue(settings, `${name} settings`),
        configured:
          Boolean(credentialsEncrypted) ||
          Object.entries(settings).some(
            ([key, item]) =>
              key !== "provider" && item !== "" && item !== null && item !== undefined,
          ),
        ...(credentialsEncrypted ? { credentialsEncrypted } : {}),
      };
    }
    return result as Prisma.InputJsonValue;
  }

  private async provisionIntegrationRecords(
    tx: Prisma.TransactionClient,
    resortId: string,
    value: unknown,
  ) {
    const integrations = jsonObject(value, "Integration settings");
    const payment = integrations.paymentGateway;
    if (payment && typeof payment === "object" && !Array.isArray(payment)) {
      const config = payment as Record<string, unknown>;
      const provider = config.provider;
      const credentials = config.credentials;
      if (
        typeof provider === "string" &&
        ["stripe", "razorpay", "cashfree"].includes(provider) &&
        credentials &&
        typeof credentials === "object" &&
        !Array.isArray(credentials)
      ) {
        const credentialValues = credentials as Record<string, unknown>;
        const required =
          provider === "stripe"
            ? ["secretKey"]
            : provider === "razorpay"
              ? ["keyId", "keySecret"]
              : ["clientId", "clientSecret"];
        if (
          required.every(
            (key) => typeof credentialValues[key] === "string" && credentialValues[key],
          )
        ) {
          const webhookSecret =
            typeof config.webhookSecret === "string" && config.webhookSecret
              ? this.encryption.encryptPaymentSecret(config.webhookSecret)
              : null;
          const enabled = config.enabled === true;
          if (enabled && !webhookSecret) {
            throw new BadRequestException("Payment gateway activation requires a webhook secret");
          }
          await tx.paymentGatewayConfig.create({
            data: {
              resortId,
              provider,
              environment: config.environment === "production" ? "production" : "sandbox",
              enabled,
              credentialsEncrypted: this.encryption.encryptPaymentSecret(
                JSON.stringify(
                  Object.fromEntries(required.map((key) => [key, credentialValues[key]])),
                ),
              ),
              webhookSecretEncrypted: webhookSecret,
            },
          });
        }
      }
    }

    const whatsapp = integrations.whatsapp;
    if (whatsapp && typeof whatsapp === "object" && !Array.isArray(whatsapp)) {
      const config = whatsapp as Record<string, unknown>;
      const credentials = config.credentials;
      if (
        config.provider === "meta" &&
        credentials &&
        typeof credentials === "object" &&
        !Array.isArray(credentials)
      ) {
        const values = credentials as Record<string, unknown>;
        if (
          ["accessToken", "phoneNumberId", "graphApiVersion"].every(
            (key) => typeof values[key] === "string" && values[key],
          )
        ) {
          await tx.communicationConfig.create({
            data: {
              resortId,
              channel: "whatsapp",
              provider: "meta",
              senderId: optionalText(config.senderId, "WhatsApp sender ID", 200) ?? null,
              senderName: optionalText(config.senderName, "WhatsApp sender name", 200) ?? null,
              credentialsEncrypted: this.encryption.encryptCommunicationSecret(
                JSON.stringify(values),
              ),
              enabled: config.enabled === true,
            },
          });
        }
      }
    }

    const ota = integrations.otaConnections;
    if (ota && typeof ota === "object" && !Array.isArray(ota)) {
      const otaConfig = ota as Record<string, unknown>;
      const connections = Array.isArray(otaConfig.connections)
        ? otaConfig.connections
        : [otaConfig];
      for (const rawConnection of connections) {
        if (!rawConnection || typeof rawConnection !== "object" || Array.isArray(rawConnection)) {
          throw new BadRequestException("OTA connections must be configuration objects");
        }
        const connection = rawConnection as Record<string, unknown>;
        const credentials = connection.credentials;
        if (
          typeof connection.channelCode !== "string" ||
          typeof connection.name !== "string" ||
          !credentials ||
          typeof credentials !== "object" ||
          Array.isArray(credentials)
        ) {
          continue;
        }
        const channel = await tx.oTAChannel.findUnique({
          where: { code: connection.channelCode },
          select: { id: true },
        });
        if (!channel) throw new BadRequestException("Unknown OTA channel code");
        await tx.oTAConnection.create({
          data: {
            resortId,
            channelId: channel.id,
            name: requiredText(connection.name, "OTA connection name", 120),
            status: "pending",
            credentialsEncrypted: this.encryption.encryptOtaSecret(JSON.stringify(credentials)),
          },
        });
      }
    }
  }

  private publicIntegrationSettings(
    value: Prisma.JsonValue | undefined,
  ): Record<string, { configured: boolean; settings?: unknown; credentialsConfigured: boolean }> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).map(([name, config]) => {
        if (!config || typeof config !== "object" || Array.isArray(config)) {
          return [name, { configured: false }];
        }
        const row = config as { settings?: unknown; configured?: unknown };
        return [
          name,
          {
            configured: row.configured === true,
            settings: row.settings ?? {},
            credentialsConfigured: Boolean(
              "credentialsEncrypted" in (config as Record<string, unknown>),
            ),
          },
        ];
      }),
    ) as Record<
      string,
      { configured: boolean; settings?: unknown; credentialsConfigured: boolean }
    >;
  }
}
