"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;

const MODULES = [
  ["website_cms", "Website and CMS"],
  ["enquiries", "Enquiry management"],
  ["booking_engine", "Booking engine"],
  ["crm", "CRM"],
  ["payment_gateway", "Payment gateway"],
  ["whatsapp", "WhatsApp"],
  ["email_sms", "Email and SMS"],
  ["ota_channel_manager", "OTA channel manager"],
  ["guest_portal", "Guest portal"],
  ["housekeeping", "Housekeeping"],
  ["maintenance", "Maintenance"],
  ["ai_concierge", "AI concierge"],
  ["marketing_automation", "Marketing automation"],
  ["advanced_analytics", "Advanced analytics"],
  ["website", "Legacy website"],
  ["cms", "Legacy CMS"],
  ["payments", "Legacy payments"],
  ["guest_automation", "Legacy guest automation"],
  ["reports", "Legacy reports"],
  ["ota_channel_management", "Legacy OTA channel management"],
  ["advanced_operations", "Legacy advanced operations"],
  ["multi_property", "Multi-property"],
] as const;

type Profile = {
  id: string;
  email: string;
  displayName: string | null;
  roles: string[];
  permissions: string[];
  mfaEnabled: boolean;
};
type PlatformRole = { code: string; name: string };
type Plan = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  packageType: string;
  deploymentModel: string;
  modules: string[];
  integrations: Record<string, unknown>;
  serviceLevels: Record<string, unknown>;
  licenseTerms: Record<string, unknown>;
  monthlyAmount: string | number | null;
  annualAmount: string | number | null;
  implementationFee: string | number | null;
  currency: string;
  trialDays: number;
  usageLimits: Record<string, unknown>;
  modulePricing: Record<string, unknown>;
  status: string;
};
type Subscription = {
  id: string;
  planCode: string;
  status: string;
  billingInterval: string;
  currency: string;
  amount: string | number;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  moduleOverrides: unknown;
  plan: Plan;
};
type Resort = {
  id: string;
  name: string;
  slug: string;
  status: string;
  timezone: string;
  currency: string;
  country: string | null;
  domains: { id: string; domain: string; status: string }[];
  websiteSettings: { template: string; branding: unknown } | null;
  subscriptions: Subscription[];
  _count: { staff: number };
};
type Deployment = {
  id: string;
  model: string;
  status: string;
  region: string | null;
  dataRegion: string | null;
  appEndpoint: string | null;
  databaseRef: string | null;
  provisionedAt: string | null;
  resort: { id: string; name: string; slug: string; status: string };
};
type CustomerRequest = {
  id: string;
  requestType: string;
  subject: string;
  details: unknown;
  status: string;
  adminResponse: string | null;
  createdAt: string;
  resort: { id: string; name: string; slug: string };
};
type IntegrationMonitor = {
  resortId: string;
  resort: { name: string; slug: string };
  integration: string;
  status: string;
  credentialsConfigured: boolean;
  updatedAt: string | null;
};
type Invoice = {
  id: string;
  invoiceNumber: string;
  resortId: string;
  amount: string | number;
  currency: string;
  status: string;
  dueAt: string | null;
  issuedAt: string;
  paymentReference: string | null;
  resort: { name: string; slug: string };
  subscription: { planCode: string; billingInterval: string };
};
type PlatformUser = {
  id: string;
  email: string;
  displayName: string | null;
  status: string;
  platformRoles: { role: { code: string; name: string } }[];
};
type Overview = {
  resorts: { total: number; active: number; suspended: number };
  subscriptions: { active: number; trialing: number };
  mrrByCurrency: { currency: string; amount: number }[];
  revenueYtdByCurrency: { currency: string; amount: number }[];
  usageThisMonth: {
    aiResponses: number;
    aiInputTokens: number;
    aiOutputTokens: number;
    estimatedAiCost: string;
    automationRuns: number;
    otaConnections: number;
  };
};
type UsageRow = {
  id: string;
  name: string;
  slug: string;
  ai: { conversations: number; inputTokens: number; outputTokens: number; estimatedCost: string };
  automationRuns: number;
  otaConnections: number;
};
type AuditPage = {
  page: number;
  pageSize: number;
  total: number;
  entries: {
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    createdAt: string;
    resort: { name: string; slug: string } | null;
    actorUser: { email: string; displayName: string | null } | null;
  }[];
};
type Health = { status: string; checks: { database: string; redis: string } };

type Props = {
  profile: Profile;
  roles: PlatformRole[];
};

let apiCsrfToken = "";

function csrfToken(): string {
  if (apiCsrfToken) return apiCsrfToken;
  const cookie = document.cookie.split("; ").find((item) => item.startsWith("castouri_csrf="));
  return cookie ? cookie.slice("castouri_csrf=".length) : "";
}

function rememberCsrfToken(response: Response) {
  const token = response.headers.get("x-csrf-token");
  if (token) apiCsrfToken = token;
}

async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(method === "GET" || method === "HEAD" ? {} : { "x-csrf-token": csrfToken() }),
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  rememberCsrfToken(response);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

function overridesFor(subscription?: Subscription) {
  const value = subscription?.moduleOverrides;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { enable: [] as string[], disable: [] as string[] };
  }
  const data = value as { enable?: unknown; disable?: unknown };
  return {
    enable: Array.isArray(data.enable)
      ? data.enable.filter((item): item is string => typeof item === "string")
      : [],
    disable: Array.isArray(data.disable)
      ? data.disable.filter((item): item is string => typeof item === "string")
      : [],
  };
}

function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "Not configured";
  return Number(value).toFixed(2);
}

export default function PlatformDashboard({ profile, roles }: Props) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [resorts, setResorts] = useState<Resort[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [customerRequests, setCustomerRequests] = useState<CustomerRequest[]>([]);
  const [integrationMonitor, setIntegrationMonitor] = useState<IntegrationMonitor[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [usage, setUsage] = useState<UsageRow[]>([]);
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [audit, setAudit] = useState<AuditPage | null>(null);
  const [settings, setSettings] = useState<Record<string, { value: unknown }>>({});
  const [tab, setTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const can = useCallback(
    (permission: string) => profile.permissions.includes(permission),
    [profile.permissions],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const hasResorts = can("platform.resorts.manage");
      const hasPlans = can("platform.subscriptions.manage");
      const hasBilling = can("platform.billing.read");
      const hasAnalytics = can("platform.analytics.read");
      const hasAudit = can("platform.audit.read");
      const hasSettings = can("platform.settings.manage");
      const hasUsers = can("platform.users.manage");
      const [
        overviewData,
        healthData,
        resortData,
        deploymentData,
        customerRequestData,
        integrationData,
        planData,
        subscriptionData,
        invoiceData,
        usageData,
        userData,
        auditData,
        settingsData,
      ] = await Promise.all([
        hasAnalytics ? api<Overview>("/platform/overview") : Promise.resolve(null),
        hasAnalytics ? api<Health>("/platform/health") : Promise.resolve(null),
        hasResorts ? api<Resort[]>("/platform/resorts") : Promise.resolve([]),
        hasResorts ? api<Deployment[]>("/platform/deployments") : Promise.resolve([]),
        hasResorts ? api<CustomerRequest[]>("/platform/customer-requests") : Promise.resolve([]),
        hasResorts ? api<IntegrationMonitor[]>("/platform/integrations") : Promise.resolve([]),
        hasPlans ? api<Plan[]>("/platform/plans") : Promise.resolve([]),
        hasPlans ? api<Subscription[]>("/platform/subscriptions") : Promise.resolve([]),
        hasBilling ? api<Invoice[]>("/platform/invoices") : Promise.resolve([]),
        hasAnalytics ? api<UsageRow[]>("/platform/usage") : Promise.resolve([]),
        hasUsers ? api<PlatformUser[]>("/auth/platform/users") : Promise.resolve([]),
        hasAudit ? api<AuditPage>("/platform/audit?page=1&pageSize=50") : Promise.resolve(null),
        hasSettings
          ? api<Record<string, { value: unknown }>>("/platform/settings")
          : Promise.resolve({}),
      ]);
      setOverview(overviewData);
      setHealth(healthData);
      setResorts(resortData);
      setDeployments(deploymentData);
      setCustomerRequests(customerRequestData);
      setIntegrationMonitor(integrationData);
      setPlans(planData);
      setSubscriptions(subscriptionData);
      setInvoices(invoiceData);
      setUsage(usageData);
      setUsers(userData);
      setAudit(auditData);
      setSettings(settingsData);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load platform data");
    } finally {
      setLoading(false);
    }
  }, [can]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const availableTabs = useMemo(
    () =>
      [
        ["overview", "Overview", "platform.analytics.read"],
        ["resorts", "Resorts", "platform.resorts.manage"],
        ["deployments", "Deployments", "platform.resorts.manage"],
        ["customer-requests", "Customer requests", "platform.resorts.manage"],
        ["integrations", "Integrations", "platform.resorts.manage"],
        ["plans", "Plans", "platform.subscriptions.manage"],
        ["subscriptions", "Subscriptions", "platform.subscriptions.manage"],
        ["billing", "Billing", "platform.billing.read"],
        ["usage", "Usage", "platform.analytics.read"],
        ["users", "Platform users", "platform.users.manage"],
        ["audit", "Audit log", "platform.audit.read"],
        ["settings", "Configuration", "platform.settings.manage"],
      ].filter(([, , permission]) => can(permission)),
    [can],
  );

  useEffect(() => {
    if (!availableTabs.some(([key]) => key === tab) && availableTabs.length) {
      setTab(availableTabs[0][0]);
    }
  }, [availableTabs, tab]);

  async function mutate(action: () => Promise<unknown>, success: string): Promise<boolean> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
      await reload();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Action failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="welcome">
        <p className="eyebrow">SAAS OPERATIONS</p>
        <h1>ResortOS platform</h1>
        <p>
          Signed in as {profile.displayName || profile.email} · {profile.roles.join(", ")}
        </p>
      </section>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <nav className="platform-tabs" aria-label="Platform sections">
        {availableTabs.map(([key, label]) => (
          <button
            type="button"
            className={tab === key ? "platform-tab selected" : "platform-tab"}
            key={key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      {loading ? (
        <p role="status">Loading platform data…</p>
      ) : (
        <div className="platform-content">
          {tab === "overview" && overview && (
            <OverviewSection overview={overview} health={health} />
          )}
          {tab === "resorts" && (
            <ResortsSection resorts={resorts} plans={plans} busy={busy} onMutate={mutate} />
          )}
          {tab === "deployments" && (
            <DeploymentsSection deployments={deployments} busy={busy} onMutate={mutate} />
          )}
          {tab === "customer-requests" && (
            <CustomerRequestsSection requests={customerRequests} busy={busy} onMutate={mutate} />
          )}
          {tab === "integrations" && (
            <IntegrationMonitorSection integrations={integrationMonitor} />
          )}
          {tab === "plans" && <PlansSection plans={plans} busy={busy} onMutate={mutate} />}
          {tab === "subscriptions" && (
            <SubscriptionsSection
              resorts={resorts}
              subscriptions={subscriptions}
              plans={plans}
              busy={busy}
              onMutate={mutate}
            />
          )}
          {tab === "billing" && (
            <BillingSection
              invoices={invoices}
              busy={busy}
              canManage={can("platform.billing.manage")}
              onMutate={mutate}
            />
          )}
          {tab === "usage" && <UsageSection usage={usage} />}
          {tab === "users" && (
            <UsersSection users={users} roles={roles} busy={busy} onMutate={mutate} />
          )}
          {tab === "audit" && <AuditSection audit={audit} />}
          {tab === "settings" && (
            <SettingsSection settings={settings} busy={busy} onMutate={mutate} />
          )}
        </div>
      )}
      <section className="platform-account">
        <div>
          <strong>Account security</strong>
          <span>{profile.mfaEnabled ? "MFA enabled" : "MFA not enabled"}</span>
        </div>
      </section>
    </>
  );
}

function OverviewSection({ overview, health }: { overview: Overview; health: Health | null }) {
  return (
    <>
      <div className="metric-grid">
        <Metric
          label="Resorts"
          value={overview.resorts.total}
          detail={`${overview.resorts.active} active · ${overview.resorts.suspended} suspended`}
        />
        <Metric
          label="Active subscriptions"
          value={overview.subscriptions.active}
          detail={`${overview.subscriptions.trialing} trialing`}
        />
        <Metric
          label="Monthly recurring revenue"
          value={
            overview.mrrByCurrency.length
              ? overview.mrrByCurrency
                  .map((row) => `${row.currency} ${row.amount.toFixed(2)}`)
                  .join(" · ")
              : "—"
          }
          detail="Annual subscriptions normalized to monthly; currencies kept separate"
        />
        <Metric
          label="Paid revenue this year"
          value={
            overview.revenueYtdByCurrency.length
              ? overview.revenueYtdByCurrency
                  .map((row) => `${row.currency} ${row.amount.toFixed(2)}`)
                  .join(" · ")
              : "—"
          }
          detail="Settled invoice totals since January 1; currencies kept separate"
        />
        <Metric
          label="Automation runs"
          value={overview.usageThisMonth.automationRuns}
          detail="Current UTC month"
        />
        <Metric
          label="AI assistant replies"
          value={overview.usageThisMonth.aiResponses}
          detail={`${overview.usageThisMonth.aiInputTokens + overview.usageThisMonth.aiOutputTokens} tokens`}
        />
        <Metric
          label="OTA connections"
          value={overview.usageThisMonth.otaConnections}
          detail="All non-deleted connections"
        />
      </div>
      <section className="card">
        <h2>System health</h2>
        {health ? (
          <div className="health-row">
            <span
              className={health.status === "ready" ? "status-pill active" : "status-pill suspended"}
            >
              {health.status}
            </span>
            <span>Database: {health.checks.database}</span>
            <span>Redis: {health.checks.redis}</span>
          </div>
        ) : (
          <p>Health data is not available.</p>
        )}
      </section>
    </>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function DeploymentsSection({
  deployments,
  busy,
  onMutate,
}: {
  deployments: Deployment[];
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  return (
    <div className="stack">
      <section className="card">
        <h2>Customer deployments</h2>
        <p className="muted">
          Shared tenants are provisioned in this platform. Dedicated and hybrid deployments remain
          pending until an infrastructure provider completes deployment and supplies an HTTPS
          endpoint.
        </p>
      </section>
      {deployments.map((deployment) => (
        <article className="card" key={deployment.id}>
          <div className="resort-heading">
            <div>
              <h3>{deployment.resort.name}</h3>
              <p>
                {deployment.resort.slug} · {deployment.model} deployment
              </p>
            </div>
            <span
              className={`status-pill ${deployment.status === "ready" ? "active" : "suspended"}`}
            >
              {deployment.status}
            </span>
          </div>
          <form
            className="form-grid compact"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void onMutate(
                () =>
                  api(`/platform/deployments/${deployment.id}`, "PATCH", {
                    status: form.get("status"),
                    region: form.get("region"),
                    dataRegion: form.get("dataRegion"),
                    appEndpoint: form.get("appEndpoint"),
                    databaseRef: form.get("databaseRef"),
                  }),
                "Deployment configuration updated.",
              );
            }}
          >
            <label>
              Lifecycle
              <select name="status" defaultValue={deployment.status}>
                {["requested", "provisioning", "ready", "failed", "decommissioned"].map(
                  (status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label>
              Infrastructure region
              <input name="region" defaultValue={deployment.region ?? ""} />
            </label>
            <label>
              Data region
              <input name="dataRegion" defaultValue={deployment.dataRegion ?? ""} />
            </label>
            <label>
              Application HTTPS endpoint
              <input name="appEndpoint" type="url" defaultValue={deployment.appEndpoint ?? ""} />
            </label>
            <label className="wide-field">
              Database reference (secret-free)
              <input name="databaseRef" defaultValue={deployment.databaseRef ?? ""} />
            </label>
            <button className="button" disabled={busy}>
              Save deployment
            </button>
          </form>
        </article>
      ))}
      {!deployments.length && (
        <section className="card">
          <p>No deployment records found.</p>
        </section>
      )}
    </div>
  );
}

function CustomerRequestsSection({
  requests,
  busy,
  onMutate,
}: {
  requests: CustomerRequest[];
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  return (
    <div className="stack">
      <section className="card">
        <h2>Customer support and service requests</h2>
        <p className="muted">
          Module, add-on, customization and support requests submitted by resort owners.
        </p>
      </section>
      {requests.map((request) => (
        <article className="card" key={request.id}>
          <div className="resort-heading">
            <div>
              <h3>{request.subject}</h3>
              <p>
                {request.resort.name} · {request.requestType} ·{" "}
                {new Date(request.createdAt).toLocaleString()}
              </p>
            </div>
            <span className="status-pill">{request.status}</span>
          </div>
          <pre className="request-details">{JSON.stringify(request.details, null, 2)}</pre>
          <form
            className="form-grid compact"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void onMutate(
                () =>
                  api(`/platform/customer-requests/${request.id}`, "PATCH", {
                    status: form.get("status"),
                    adminResponse: form.get("adminResponse"),
                  }),
                "Customer request updated.",
              );
            }}
          >
            <label>
              Status
              <select name="status" defaultValue={request.status}>
                {["open", "in_progress", "waiting_customer", "completed", "declined"].map(
                  (status) => (
                    <option key={status} value={status}>
                      {status.replaceAll("_", " ")}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="wide-field">
              Response
              <textarea name="adminResponse" rows={2} defaultValue={request.adminResponse ?? ""} />
            </label>
            <button className="button" disabled={busy}>
              Update request
            </button>
          </form>
        </article>
      ))}
      {!requests.length && (
        <section className="card">
          <p>No customer requests yet.</p>
        </section>
      )}
    </div>
  );
}

function IntegrationMonitorSection({ integrations }: { integrations: IntegrationMonitor[] }) {
  return (
    <section className="card">
      <h2>Integration configuration monitoring</h2>
      <p className="muted">
        This view reports saved configuration and OTA connection state; it does not perform live
        provider health checks.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Resort</th>
              <th>Integration</th>
              <th>Status</th>
              <th>Credentials</th>
              <th>Last updated</th>
            </tr>
          </thead>
          <tbody>
            {integrations.map((integration, index) => (
              <tr key={`${integration.resortId}-${integration.integration}-${index}`}>
                <td>{integration.resort.name}</td>
                <td>{integration.integration}</td>
                <td>{integration.status}</td>
                <td>
                  {integration.credentialsConfigured
                    ? "Encrypted credentials saved"
                    : "No credentials"}
                </td>
                <td>
                  {integration.updatedAt ? new Date(integration.updatedAt).toLocaleString() : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!integrations.length && <p>No integration configuration records found.</p>}
    </section>
  );
}

function ResortsSection({
  resorts,
  plans,
  busy,
  onMutate,
}: {
  resorts: Resort[];
  plans: Plan[];
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const [domain, setDomain] = useState<Record<string, string>>({});
  const [brandingText, setBrandingText] = useState<Record<string, string>>({});
  const [moduleChanges, setModuleChanges] = useState<
    Record<string, { enable: string[]; disable: string[] }>
  >({});
  const firstPlan = plans.find((plan) => plan.status === "active")?.code ?? "";

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const jsonFields = [
      "businessInformation",
      "contactInformation",
      "branding",
      "roomCategories",
      "roomInventory",
      "pricing",
      "facilities",
      "images",
      "integrationSettings",
    ];
    const parsed: Record<string, unknown> = {};
    try {
      for (const field of jsonFields) {
        const value = String(form.get(field) ?? "");
        parsed[field] = value
          ? JSON.parse(value)
          : field.endsWith("Information") || field === "branding" || field === "integrationSettings"
            ? {}
            : [];
      }
    } catch {
      window.alert("All onboarding configuration fields must contain valid JSON.");
      return;
    }
    await onMutate(
      () =>
        api("/platform/resorts", "POST", {
          name: form.get("name"),
          slug: form.get("slug"),
          timezone: form.get("timezone"),
          currency: form.get("currency"),
          country: form.get("country"),
          planCode: form.get("planCode"),
          billingInterval: form.get("billingInterval"),
          theme: form.get("theme"),
          websiteDomain: form.get("websiteDomain"),
          businessInformation: parsed.businessInformation,
          contactInformation: parsed.contactInformation,
          branding: parsed.branding,
          roomCategories: parsed.roomCategories,
          roomInventory: parsed.roomInventory,
          pricing: parsed.pricing,
          facilities: parsed.facilities,
          images: parsed.images,
          integrationSettings: parsed.integrationSettings,
        }),
      "Resort provisioned.",
    );
    formElement.reset();
  }

  return (
    <div className="stack">
      <section className="card">
        <h2>Create resort account</h2>
        <p className="muted">
          Provision a tenant, branded website settings and a trial or paid subscription.
        </p>
        <form className="form-grid" onSubmit={(event) => void create(event)}>
          <label>
            Property name
            <input name="name" required />
          </label>
          <label>
            Slug
            <input name="slug" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required />
          </label>
          <label>
            Time zone
            <input name="timezone" defaultValue="UTC" required />
          </label>
          <label>
            Property currency
            <input name="currency" defaultValue="USD" maxLength={3} required />
          </label>
          <label>
            Country code
            <input name="country" maxLength={2} />
          </label>
          <label>
            Plan
            <select name="planCode" defaultValue={firstPlan} required>
              {plans
                .filter((plan) => plan.status === "active")
                .map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Billing interval
            <select name="billingInterval" defaultValue="monthly">
              <option value="monthly">Monthly</option>
              <option value="annual">Annual</option>
            </select>
          </label>
          <label>
            Website theme
            <input name="theme" defaultValue="coastal-editorial" />
          </label>
          <label>
            Website domain
            <input name="websiteDomain" placeholder="stay.example.com" />
          </label>
          <details className="wide-field">
            <summary>Business, contact and brand details (JSON)</summary>
            <div className="form-grid compact">
              <label>
                Business information
                <textarea
                  name="businessInformation"
                  rows={3}
                  defaultValue={'{"legalName":"","registrationNumber":"","address":""}'}
                />
              </label>
              <label>
                Contact information
                <textarea
                  name="contactInformation"
                  rows={3}
                  defaultValue={'{"name":"","email":"","phone":""}'}
                />
              </label>
              <label className="wide-field">
                Logo, colors, typography, login/email branding
                <textarea
                  name="branding"
                  rows={3}
                  defaultValue={
                    '{"logoUrl":"","primaryColor":"#173c36","accentColor":"#c89b5c","fontFamily":"Inter","loginBranding":{},"emailTemplates":{},"notificationIdentity":{}}'
                  }
                />
              </label>
            </div>
          </details>
          <details className="wide-field">
            <summary>Rooms, pricing, facilities and image references (JSON)</summary>
            <div className="form-grid compact">
              <label>
                Room categories
                <textarea name="roomCategories" rows={3} defaultValue="[]" />
              </label>
              <label>
                Room inventory
                <textarea name="roomInventory" rows={3} defaultValue="[]" />
              </label>
              <label>
                Pricing
                <textarea name="pricing" rows={3} defaultValue="[]" />
              </label>
              <label>
                Facilities
                <textarea name="facilities" rows={3} defaultValue="[]" />
              </label>
              <label className="wide-field">
                Image URLs or media references
                <textarea name="images" rows={3} defaultValue="[]" />
              </label>
            </div>
          </details>
          <details className="wide-field">
            <summary>Payment, WhatsApp and OTA settings (credentials are encrypted)</summary>
            <label>
              Integration settings
              <textarea
                name="integrationSettings"
                rows={4}
                defaultValue={
                  '{"paymentGateway":{"provider":""},"whatsapp":{"provider":""},"otaConnections":{}}'
                }
              />
            </label>
          </details>
          <button className="button" disabled={busy || !plans.length}>
            Create account
          </button>
        </form>
        <p className="data-note">
          Paid provisioning requires a configured plan price. Trial duration is set on the plan.
          Resort owner invitations are managed separately.
        </p>
      </section>

      <section className="section-heading">
        <h2>Resort accounts</h2>
        <span>{resorts.length} tenants</span>
      </section>
      {resorts.map((resort) => {
        const subscription = resort.subscriptions[0];
        const changes = moduleChanges[resort.id] ?? overridesFor(subscription);
        const overrides = overridesFor(subscription);
        return (
          <article className="card resort-card" key={resort.id}>
            <div className="resort-heading">
              <div>
                <h3>{resort.name}</h3>
                <p>
                  {resort.slug} · {resort.timezone} · {resort.currency} · {resort._count.staff}{" "}
                  staff
                </p>
              </div>
              <span
                className={`status-pill ${resort.status === "active" ? "active" : "suspended"}`}
              >
                {resort.status}
              </span>
            </div>
            <div className="button-row">
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void onMutate(
                    () =>
                      api(`/platform/resorts/${resort.id}/status`, "PATCH", {
                        status: resort.status === "active" ? "suspended" : "active",
                      }),
                    resort.status === "active"
                      ? "Resort suspended; active resort sessions were revoked."
                      : "Resort activated.",
                  )
                }
              >
                {resort.status === "active" ? "Suspend resort" : "Activate resort"}
              </button>
              {subscription && (
                <span className="muted-inline">
                  {subscription.plan.name} · {subscription.status} · {subscription.billingInterval}{" "}
                  · {subscription.currency} {money(subscription.amount)}
                </span>
              )}
            </div>
            <details>
              <summary>Edit resort details</summary>
              <form
                className="form-grid compact"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void onMutate(
                    () =>
                      api(`/platform/resorts/${resort.id}`, "PATCH", {
                        name: form.get("name"),
                        slug: form.get("slug"),
                        timezone: form.get("timezone"),
                        currency: form.get("currency"),
                        country: form.get("country"),
                      }),
                    "Resort details updated.",
                  );
                }}
              >
                <label>
                  Name
                  <input name="name" defaultValue={resort.name} required />
                </label>
                <label>
                  Slug
                  <input name="slug" defaultValue={resort.slug} required />
                </label>
                <label>
                  Time zone
                  <input name="timezone" defaultValue={resort.timezone} required />
                </label>
                <label>
                  Currency
                  <input name="currency" defaultValue={resort.currency} maxLength={3} required />
                </label>
                <label>
                  Country
                  <input name="country" defaultValue={resort.country ?? ""} maxLength={2} />
                </label>
                <button className="button" disabled={busy}>
                  Save resort
                </button>
              </form>
            </details>
            <details>
              <summary>Custom domains</summary>
              <div className="domain-list">
                {resort.domains.map((item) => (
                  <div className="domain-row" key={item.id}>
                    <span>
                      {item.domain} <small>· {item.status}</small>
                    </span>
                    <select
                      value={item.status}
                      onChange={(event) =>
                        void onMutate(
                          () =>
                            api(`/platform/resorts/${resort.id}/domains/${item.id}`, "PATCH", {
                              status: event.target.value,
                            }),
                          "Domain status updated.",
                        )
                      }
                    >
                      <option value="pending">Pending</option>
                      <option value="verified">Verified</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                ))}
              </div>
              <form
                className="inline-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = domain[resort.id] ?? "";
                  void onMutate(
                    () => api(`/platform/resorts/${resort.id}/domains`, "POST", { domain: value }),
                    "Domain added. DNS verification remains pending.",
                  );
                  setDomain((current) => ({ ...current, [resort.id]: "" }));
                }}
              >
                <input
                  aria-label="Custom domain"
                  placeholder="stay.example.com"
                  value={domain[resort.id] ?? ""}
                  onChange={(event) =>
                    setDomain((current) => ({ ...current, [resort.id]: event.target.value }))
                  }
                  required
                />
                <button className="button secondary" disabled={busy}>
                  Add domain
                </button>
              </form>
              <p className="data-note">
                Marking a domain verified is an administrative assertion; DNS/TLS verification is
                not automated.
              </p>
            </details>
            <details>
              <summary>Branding and theme</summary>
              <form
                className="form-grid compact"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  let branding: unknown;
                  try {
                    branding = JSON.parse(String(form.get("branding")));
                  } catch {
                    window.alert("Branding must be valid JSON.");
                    return;
                  }
                  void onMutate(
                    () =>
                      api(`/platform/resorts/${resort.id}/branding`, "PATCH", {
                        theme: form.get("theme"),
                        branding,
                      }),
                    "Branding updated.",
                  );
                }}
              >
                <label>
                  Theme
                  <input
                    name="theme"
                    defaultValue={resort.websiteSettings?.template ?? "coastal-editorial"}
                    required
                  />
                </label>
                <label className="wide-field">
                  Branding JSON
                  <textarea
                    name="branding"
                    rows={4}
                    defaultValue={
                      brandingText[resort.id] ??
                      JSON.stringify(resort.websiteSettings?.branding ?? {}, null, 2)
                    }
                    onChange={(event) =>
                      setBrandingText((current) => ({
                        ...current,
                        [resort.id]: event.target.value,
                      }))
                    }
                  />
                </label>
                <button className="button" disabled={busy}>
                  Save branding
                </button>
              </form>
            </details>
            {subscription && (
              <details>
                <summary>Module entitlements</summary>
                <div className="module-grid">
                  {MODULES.map(([code, label]) => {
                    const isEnabled =
                      changes.enable.includes(code) ||
                      (!changes.disable.includes(code) && subscription.plan.modules.includes(code));
                    const value = changes.enable.includes(code)
                      ? "enabled"
                      : changes.disable.includes(code)
                        ? "disabled"
                        : "plan";
                    return (
                      <label key={code}>
                        {label}
                        <select
                          value={value}
                          onChange={(event) =>
                            setModuleChanges((current) => {
                              const state = current[resort.id] ?? overrides;
                              const enable = state.enable.filter((item) => item !== code);
                              const disable = state.disable.filter((item) => item !== code);
                              if (event.target.value === "enabled") enable.push(code);
                              if (event.target.value === "disabled") disable.push(code);
                              return { ...current, [resort.id]: { enable, disable } };
                            })
                          }
                        >
                          <option value="plan">
                            Plan default ({subscription.plan.modules.includes(code) ? "on" : "off"})
                          </option>
                          <option value="enabled">Enabled override</option>
                          <option value="disabled">Disabled override</option>
                        </select>
                        <small>{isEnabled ? "Effective: enabled" : "Effective: disabled"}</small>
                      </label>
                    );
                  })}
                </div>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void onMutate(
                      () => api(`/platform/resorts/${resort.id}/modules`, "PATCH", changes),
                      "Module overrides saved.",
                    )
                  }
                >
                  Save module overrides
                </button>
              </details>
            )}
          </article>
        );
      })}
      {!resorts.length && (
        <section className="card">
          <p>No resort accounts yet.</p>
        </section>
      )}
    </div>
  );
}

function PlansSection({
  plans,
  busy,
  onMutate,
}: {
  plans: Plan[];
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState("");
  const [modules, setModules] = useState<string[]>([]);
  function save(event: FormEvent<HTMLFormElement>, existing?: Plan) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let usageLimits: unknown;
    let modulePricing: unknown;
    let integrations: unknown;
    let serviceLevels: unknown;
    let licenseTerms: unknown;
    try {
      usageLimits = JSON.parse(String(form.get("usageLimits")));
      modulePricing = JSON.parse(String(form.get("modulePricing")));
      integrations = JSON.parse(String(form.get("integrations")));
      serviceLevels = JSON.parse(String(form.get("serviceLevels")));
      licenseTerms = JSON.parse(String(form.get("licenseTerms")));
    } catch {
      window.alert(
        "Limits, pricing, integrations, service levels and licence terms must be valid JSON.",
      );
      return;
    }
    const code = String(form.get("code"));
    const data = {
      code,
      name: form.get("name"),
      description: form.get("description"),
      packageType: form.get("packageType"),
      deploymentModel: form.get("deploymentModel"),
      modules,
      monthlyAmount: form.get("monthlyAmount") || null,
      annualAmount: form.get("annualAmount") || null,
      implementationFee: form.get("implementationFee") || 0,
      currency: form.get("currency"),
      trialDays: Number(form.get("trialDays")),
      usageLimits,
      modulePricing,
      integrations,
      serviceLevels,
      licenseTerms,
      status: form.get("status"),
    };
    void onMutate(
      () =>
        api(
          existing ? `/platform/plans/${existing.code}` : "/platform/plans",
          existing ? "PATCH" : "POST",
          data,
        ),
      existing ? "Plan updated." : "Plan created.",
    );
  }
  return (
    <div className="stack">
      <section className="card">
        <h2>Subscription plans</h2>
        <p className="muted">
          Monthly and annual prices, trial length, modules and usage limits are configurable. Prices
          are left unset until configured.
        </p>
        <div className="plan-grid">
          {plans.map((plan) => (
            <button
              className={selected === plan.code ? "plan-choice selected" : "plan-choice"}
              key={plan.code}
              onClick={() => {
                setSelected(plan.code);
                setModules(plan.modules);
              }}
            >
              <strong>{plan.name}</strong>
              <span>
                {plan.code} · {plan.status}
              </span>
              <small>{plan.modules.length} modules</small>
            </button>
          ))}
          <button
            className="plan-choice"
            onClick={() => {
              setSelected("");
              setModules([]);
            }}
          >
            + New plan
          </button>
        </div>
      </section>
      {(() => {
        const existing = plans.find((plan) => plan.code === selected);
        return (
          <section className="card">
            <h2>{existing ? `Configure ${existing.name}` : "Create plan"}</h2>
            <form
              className="form-grid"
              key={existing?.code ?? "new"}
              onSubmit={(event) => save(event, existing)}
            >
              <label>
                Plan code
                <input
                  name="code"
                  defaultValue={existing?.code ?? ""}
                  required
                  disabled={Boolean(existing)}
                />
              </label>
              <label>
                Name
                <input name="name" defaultValue={existing?.name ?? ""} required />
              </label>
              <label className="wide-field">
                Description
                <input name="description" defaultValue={existing?.description ?? ""} />
              </label>
              <label>
                Package type
                <select
                  name="packageType"
                  defaultValue={existing?.packageType ?? "resort_professional"}
                >
                  <option value="website_starter">Website Starter</option>
                  <option value="resort_professional">Resort Professional</option>
                  <option value="resort_enterprise">Resort Enterprise</option>
                  <option value="dedicated_deployment">Dedicated Deployment</option>
                  <option value="white_label_ownership">White-Label Ownership</option>
                </select>
              </label>
              <label>
                Deployment model
                <select name="deploymentModel" defaultValue={existing?.deploymentModel ?? "shared"}>
                  <option value="shared">Shared multi-tenant</option>
                  <option value="dedicated">Dedicated</option>
                  <option value="hybrid">Hybrid</option>
                </select>
              </label>
              <label>
                Monthly amount
                <input
                  name="monthlyAmount"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={existing?.monthlyAmount ?? ""}
                />
              </label>
              <label>
                Annual amount
                <input
                  name="annualAmount"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={existing?.annualAmount ?? ""}
                />
              </label>
              <label>
                One-time implementation fee
                <input
                  name="implementationFee"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={existing?.implementationFee ?? 0}
                />
              </label>
              <label>
                Currency
                <input
                  name="currency"
                  maxLength={3}
                  defaultValue={existing?.currency ?? "USD"}
                  required
                />
              </label>
              <label>
                Trial days
                <input
                  name="trialDays"
                  type="number"
                  min="0"
                  max="365"
                  defaultValue={existing?.trialDays ?? 0}
                />
              </label>
              <label>
                Status
                <select name="status" defaultValue={existing?.status ?? "active"}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              <fieldset className="module-field wide-field">
                <legend>Included modules</legend>
                {MODULES.map(([code, label]) => (
                  <label className="check-row" key={code}>
                    <input
                      type="checkbox"
                      checked={modules.includes(code)}
                      onChange={(event) =>
                        setModules((values) =>
                          event.target.checked
                            ? [...values, code]
                            : values.filter((item) => item !== code),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              <label className="wide-field">
                Usage limits JSON
                <textarea
                  name="usageLimits"
                  rows={3}
                  defaultValue={JSON.stringify(existing?.usageLimits ?? {}, null, 2)}
                />
              </label>
              <label className="wide-field">
                Module pricing JSON
                <textarea
                  name="modulePricing"
                  rows={3}
                  defaultValue={JSON.stringify(existing?.modulePricing ?? {}, null, 2)}
                />
              </label>
              <label className="wide-field">
                Integrations JSON
                <textarea
                  name="integrations"
                  rows={3}
                  defaultValue={JSON.stringify(existing?.integrations ?? {}, null, 2)}
                />
              </label>
              <label className="wide-field">
                Service levels and SLAs JSON
                <textarea
                  name="serviceLevels"
                  rows={3}
                  defaultValue={JSON.stringify(existing?.serviceLevels ?? {}, null, 2)}
                />
              </label>
              <label className="wide-field">
                Contractual licence terms JSON
                <textarea
                  name="licenseTerms"
                  rows={3}
                  defaultValue={JSON.stringify(existing?.licenseTerms ?? {}, null, 2)}
                />
              </label>
              <p className="data-note wide-field">
                Source-code access and intellectual-property transfer remain disabled unless
                explicitly documented in a separately approved licence.
              </p>
              <button className="button" disabled={busy}>
                {existing ? "Save plan" : "Create plan"}
              </button>
            </form>
          </section>
        );
      })()}
    </div>
  );
}

function SubscriptionsSection({
  resorts,
  subscriptions,
  plans,
  busy,
  onMutate,
}: {
  resorts: Resort[];
  subscriptions: Subscription[];
  plans: Plan[];
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  return (
    <section className="card">
      <h2>Subscriptions</h2>
      <p className="muted">
        Plan changes take effect immediately and issue a full-period invoice; no proration or
        payment processor is configured.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Resort</th>
              <th>Plan</th>
              <th>Term</th>
              <th>Price</th>
              <th>Status</th>
              <th>Renewal / expiry</th>
              <th>Change plan</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {subscriptions.map((subscription) => {
              const resort = resorts.find((row) =>
                row.subscriptions.some((item) => item.id === subscription.id),
              );
              return (
                <tr key={subscription.id}>
                  <td>{resort?.name ?? subscription.plan.name}</td>
                  <td>{subscription.plan.name}</td>
                  <td>{subscription.billingInterval}</td>
                  <td>
                    {subscription.currency} {money(subscription.amount)}
                  </td>
                  <td>
                    {subscription.status}
                    {subscription.trialEndsAt
                      ? ` · trial ends ${new Date(subscription.trialEndsAt).toLocaleDateString()}`
                      : ""}
                  </td>
                  <td>
                    {subscription.currentPeriodEnd
                      ? new Date(subscription.currentPeriodEnd).toLocaleDateString()
                      : "Not scheduled"}
                    {subscription.currentPeriodEnd &&
                    new Date(subscription.currentPeriodEnd).getTime() - Date.now() <
                      30 * 24 * 60 * 60 * 1000 ? (
                      <small className="renewal-alert">Renewal due within 30 days</small>
                    ) : null}
                  </td>
                  <td>
                    <select
                      aria-label={`Change plan for ${resort?.name ?? subscription.id}`}
                      defaultValue=""
                      onChange={(event) => {
                        if (!event.target.value || !resort) return;
                        const [planCode, billingInterval] = event.target.value.split("|");
                        void onMutate(
                          () =>
                            api(`/platform/resorts/${resort.id}/subscription`, "POST", {
                              planCode,
                              billingInterval,
                            }),
                          "Subscription changed and invoice created.",
                        );
                      }}
                    >
                      <option value="">Select…</option>
                      {plans
                        .filter((plan) => plan.status === "active")
                        .flatMap((plan) =>
                          ["monthly", "annual"].map((term) => (
                            <option key={`${plan.code}|${term}`} value={`${plan.code}|${term}`}>
                              {plan.name} · {term} ·{" "}
                              {money(term === "annual" ? plan.annualAmount : plan.monthlyAmount)}
                            </option>
                          )),
                        )}
                    </select>
                    <button
                      className="button secondary"
                      disabled={busy || ["suspended", "canceled"].includes(subscription.status)}
                      onClick={() =>
                        void onMutate(
                          () =>
                            api(`/platform/subscriptions/${subscription.id}/invoices`, "POST", {}),
                          "Renewal invoice issued.",
                        )
                      }
                    >
                      Issue renewal invoice
                    </button>
                    <details>
                      <summary>One-time charge</summary>
                      <form
                        className="form-grid compact"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const form = new FormData(event.currentTarget);
                          void onMutate(
                            () =>
                              api(`/platform/subscriptions/${subscription.id}/charges`, "POST", {
                                chargeType: form.get("chargeType"),
                                description: form.get("description"),
                                amount: form.get("amount"),
                              }),
                            "One-time invoice created.",
                          );
                        }}
                      >
                        <label>
                          Charge type
                          <select name="chargeType" defaultValue="addon">
                            <option value="setup">Implementation fee</option>
                            <option value="addon">Add-on purchase</option>
                            <option value="custom_development">Custom development</option>
                          </select>
                        </label>
                        <label>
                          Amount
                          <input name="amount" type="number" min="0.01" step="0.01" required />
                        </label>
                        <label>
                          Description
                          <input name="description" required maxLength={500} />
                        </label>
                        <button className="button secondary" disabled={busy}>
                          Create charge
                        </button>
                      </form>
                    </details>
                  </td>
                  <td>
                    <select
                      aria-label="Subscription status"
                      value={subscription.status}
                      disabled={busy}
                      onChange={(event) =>
                        void onMutate(
                          () =>
                            api(`/platform/subscriptions/${subscription.id}/status`, "PATCH", {
                              status: event.target.value,
                            }),
                          `Subscription marked ${event.target.value}.`,
                        )
                      }
                    >
                      {["trialing", "active", "past_due", "suspended", "canceled", "expired"].map(
                        (status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ),
                      )}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!subscriptions.length && <p>No subscriptions found.</p>}
    </section>
  );
}

function BillingSection({
  invoices,
  busy,
  canManage,
  onMutate,
}: {
  invoices: Invoice[];
  busy: boolean;
  canManage: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const [references, setReferences] = useState<Record<string, string>>({});
  return (
    <section className="card">
      <h2>Billing history</h2>
      <p className="data-note">
        Marking an invoice paid records an administrator-entered reference only; it does not collect
        or verify funds with a payment provider.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Resort</th>
              <th>Period</th>
              <th>Amount</th>
              <th>Due</th>
              <th>Status</th>
              <th>Payment reference</th>
              <th>Record</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => (
              <tr key={invoice.id}>
                <td>{invoice.invoiceNumber}</td>
                <td>{invoice.resort.name}</td>
                <td>
                  {invoice.subscription.planCode} · {invoice.subscription.billingInterval}
                </td>
                <td>
                  {invoice.currency} {money(invoice.amount)}
                </td>
                <td>{invoice.dueAt ? new Date(invoice.dueAt).toLocaleDateString() : "—"}</td>
                <td>{invoice.status}</td>
                <td>
                  <input
                    aria-label="Payment reference"
                    value={references[invoice.id] ?? invoice.paymentReference ?? ""}
                    onChange={(event) =>
                      setReferences((current) => ({ ...current, [invoice.id]: event.target.value }))
                    }
                  />
                </td>
                <td>
                  {canManage && (
                    <button
                      className="button secondary"
                      disabled={busy || invoice.status === "paid"}
                      onClick={() =>
                        void onMutate(
                          () =>
                            api(`/platform/invoices/${invoice.id}`, "PATCH", {
                              status: "paid",
                              paymentReference: references[invoice.id] ?? invoice.paymentReference,
                            }),
                          "Invoice marked paid with the supplied reference.",
                        )
                      }
                    >
                      Record paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!invoices.length && <p>No invoices have been issued.</p>}
    </section>
  );
}

function UsageSection({ usage }: { usage: UsageRow[] }) {
  return (
    <section className="card">
      <h2>Resort usage this month (UTC)</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Resort</th>
              <th>AI conversations</th>
              <th>AI tokens</th>
              <th>Estimated AI cost</th>
              <th>Automation runs</th>
              <th>OTA connections</th>
            </tr>
          </thead>
          <tbody>
            {usage.map((row) => (
              <tr key={row.id}>
                <td>
                  {row.name}
                  <small className="table-subtitle">{row.slug}</small>
                </td>
                <td>{row.ai.conversations}</td>
                <td>{row.ai.inputTokens + row.ai.outputTokens}</td>
                <td>{row.ai.estimatedCost}</td>
                <td>{row.automationRuns}</td>
                <td>{row.otaConnections}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="data-note">
        AI cost is the recorded estimate from provider usage rows; unreported provider usage is not
        included.
      </p>
      {!usage.length && <p>No usage data is available.</p>}
    </section>
  );
}

function UsersSection({
  users,
  roles,
  busy,
  onMutate,
}: {
  users: PlatformUser[];
  roles: PlatformRole[];
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const [selectedRoles, setSelectedRoles] = useState<Record<string, string[]>>({});
  const [newUserRoles, setNewUserRoles] = useState<string[]>([]);
  return (
    <section className="card">
      <h2>Platform users</h2>
      <p className="muted">
        Role updates are audited. The final active Super Admin cannot be removed or deactivated.
      </p>
      <form
        className="platform-user-invite"
        onSubmit={(event) => {
          event.preventDefault();
          const formElement = event.currentTarget;
          const form = new FormData(formElement);
          void onMutate(
            () =>
              api("/auth/platform/users", "POST", {
                email: form.get("email"),
                displayName: form.get("displayName"),
                roleCodes: newUserRoles,
              }),
            "Platform user created. Verify your email and choose a password using the emailed instructions.",
          ).then((created) => {
            if (created) {
              formElement.reset();
              setNewUserRoles([]);
            }
          });
        }}
      >
        <h3>Create platform user</h3>
        <div className="form-grid">
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <label>
            Display name
            <input name="displayName" />
          </label>
          <fieldset>
            <legend>Platform roles</legend>
            {roles.map((role) => (
              <label className="check-row" key={role.code}>
                <input
                  type="checkbox"
                  checked={newUserRoles.includes(role.code)}
                  onChange={(event) =>
                    setNewUserRoles((current) =>
                      event.target.checked
                        ? [...current, role.code]
                        : current.filter((code) => code !== role.code),
                    )
                  }
                />
                {role.name}
              </label>
            ))}
          </fieldset>
          <button className="button" disabled={busy || newUserRoles.length === 0}>
            Create and invite
          </button>
        </div>
      </form>
      <div className="user-list">
        {users.map((user) => {
          const currentRoles =
            selectedRoles[user.id] ?? user.platformRoles.map(({ role }) => role.code);
          return (
            <article className="user-row" key={user.id}>
              <div className="user-heading">
                <strong>{user.displayName || user.email}</strong>
                <span>
                  {user.email} · {user.status}
                </span>
              </div>
              <div className="role-picker">
                {roles.map((role) => (
                  <label className="check-row" key={role.code}>
                    <input
                      type="checkbox"
                      checked={currentRoles.includes(role.code)}
                      onChange={(event) =>
                        setSelectedRoles((current) => ({
                          ...current,
                          [user.id]: event.target.checked
                            ? [...currentRoles, role.code]
                            : currentRoles.filter((code) => code !== role.code),
                        }))
                      }
                    />
                    {role.name}
                  </label>
                ))}
              </div>
              <div className="button-row">
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void onMutate(
                      () =>
                        api(`/auth/platform/users/${user.id}/roles`, "PUT", {
                          roleCodes: currentRoles,
                        }),
                      "Platform roles updated.",
                    )
                  }
                >
                  Save roles
                </button>
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void onMutate(
                      () =>
                        api(`/platform/users/${user.id}/status`, "PATCH", {
                          status: user.status === "active" ? "inactive" : "active",
                        }),
                      user.status === "active"
                        ? "Platform user deactivated; sessions revoked."
                        : "Platform user activated.",
                    )
                  }
                >
                  {user.status === "active" ? "Deactivate" : "Activate"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {!users.length && <p>No platform users found.</p>}
    </section>
  );
}

function AuditSection({ audit }: { audit: AuditPage | null }) {
  if (!audit)
    return (
      <section className="card">
        <p>Audit log is unavailable.</p>
      </section>
    );
  return (
    <section className="card">
      <h2>Platform-wide audit log</h2>
      <p className="muted">
        {audit.total} events · latest {audit.entries.length} shown. Payloads are excluded from this
        view.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Resort</th>
              <th>Action</th>
              <th>Entity</th>
            </tr>
          </thead>
          <tbody>
            {audit.entries.map((entry) => (
              <tr key={entry.id}>
                <td>{new Date(entry.createdAt).toLocaleString()}</td>
                <td>{entry.actorUser?.displayName || entry.actorUser?.email || "System"}</td>
                <td>{entry.resort?.name ?? "Platform"}</td>
                <td>{entry.action}</td>
                <td>
                  {entry.entityType} · {entry.entityId}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SettingsSection({
  settings,
  busy,
  onMutate,
}: {
  settings: Record<string, { value: unknown }>;
  busy: boolean;
  onMutate: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  useEffect(() => {
    setText(
      JSON.stringify(
        Object.fromEntries(Object.entries(settings).map(([key, item]) => [key, item.value])),
        null,
        2,
      ),
    );
  }, [settings]);
  return (
    <section className="card">
      <h2>Platform configuration</h2>
      <p className="muted">
        Settings are stored as JSON values with platform scope. Do not store credentials here.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          let values: unknown;
          try {
            values = JSON.parse(text);
          } catch {
            window.alert("Settings must be valid JSON.");
            return;
          }
          void onMutate(
            () => api("/platform/settings", "PATCH", { settings: values }),
            "Platform settings saved.",
          );
        }}
      >
        <label>
          Settings JSON
          <textarea rows={14} value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <button className="button" disabled={busy}>
          Save configuration
        </button>
      </form>
    </section>
  );
}
