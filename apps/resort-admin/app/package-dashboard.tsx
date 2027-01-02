"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;

type Props = {
  displayName: string | null;
  email: string;
  onBack: () => void;
  onSignOut: () => void;
};

type Account = {
  subscription: {
    id: string;
    status: string;
    billingInterval: string;
    amount: string | number;
    currency: string;
    currentPeriodEnd: string | null;
    trialEndsAt: string | null;
    setupFee: string | number;
    plan: {
      name: string;
      packageType: string;
      deploymentModel: string;
      modules: string[];
      licenseTerms: Record<string, unknown>;
      serviceLevels: Record<string, unknown>;
    };
  } | null;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    amount: string | number;
    currency: string;
    status: string;
    issuedAt: string;
    dueAt: string | null;
    chargeType: string;
    description: string | null;
  }>;
  deployment: {
    model: string;
    status: string;
    region: string | null;
    dataRegion: string | null;
    appEndpoint: string | null;
  } | null;
  integrations: Record<
    string,
    { configured: boolean; credentialsConfigured?: boolean; settings?: unknown }
  >;
  requests: Array<{
    id: string;
    requestType: string;
    subject: string;
    status: string;
    adminResponse: string | null;
    createdAt: string;
  }>;
};

let apiCsrfToken = "";

function csrfToken(): string {
  if (apiCsrfToken) return apiCsrfToken;
  return (
    document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith("castouri_csrf="))
      ?.slice("castouri_csrf=".length) ?? ""
  );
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
      ...(method === "GET" ? {} : { "x-csrf-token": csrfToken() }),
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

export default function PackageDashboard({ displayName, email, onBack, onSignOut }: Props) {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const reload = useCallback(async () => {
    setError("");
    try {
      setAccount(await api<Account>("/resort-operations/subscription"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load subscription details");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    let details: unknown;
    try {
      details = JSON.parse(String(form.get("details") || "{}"));
    } catch {
      setError("Request details must be valid JSON.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api("/resort-operations/subscription/requests", "POST", {
        requestType: form.get("requestType"),
        subject: form.get("subject"),
        details,
      });
      formElement.reset();
      setMessage("Your request has been submitted.");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not submit request");
    } finally {
      setBusy(false);
    }
  }

  async function downloadInvoice(invoiceId: string, invoiceNumber: string) {
    setError("");
    try {
      const response = await fetch(
        `${API}/resort-operations/subscription/invoices/${invoiceId}/download`,
        {
          credentials: "include",
          headers: { "x-csrf-token": csrfToken() },
        },
      );
      rememberCsrfToken(response);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message ?? `Invoice download failed (${response.status})`);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${invoiceNumber}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not download invoice");
    }
  }

  const subscription = account?.subscription;
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Velora Cove Resort admin home">
          <img src="/velora-cove-logo.svg" alt="Velora Cove" />
          <span>RESORT ADMIN</span>
        </a>
        <div className="account-actions">
          <button className="button secondary" onClick={onBack}>
            Back to operations
          </button>
          <button className="button secondary" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </header>
      <section className="welcome">
        <p className="eyebrow">CUSTOMER ACCOUNT</p>
        <h1>Package, billing & support</h1>
        <p>{displayName || email}</p>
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
      {loading ? (
        <p role="status">Loading account details…</p>
      ) : (
        <div className="grid">
          <section className="card">
            <h2>Purchased package</h2>
            {subscription ? (
              <>
                <p>
                  <strong>{subscription.plan.name}</strong> · {subscription.plan.packageType}
                </p>
                <p>
                  {subscription.status} · {subscription.billingInterval} · {subscription.currency}{" "}
                  {Number(subscription.amount).toFixed(2)}
                </p>
                <p>
                  {subscription.trialEndsAt
                    ? `Trial ends ${new Date(subscription.trialEndsAt).toLocaleDateString()}`
                    : `Renewal date ${subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd).toLocaleDateString() : "not scheduled"}`}
                </p>
                <p>
                  One-time setup fee: {subscription.currency}{" "}
                  {Number(subscription.setupFee).toFixed(2)}
                </p>
                <h3>Enabled modules</h3>
                <ul>
                  {subscription.plan.modules.map((module) => (
                    <li key={module}>{module.replaceAll("_", " ")}</li>
                  ))}
                </ul>
                <h3>Service and licence terms</h3>
                <p>{JSON.stringify(subscription.plan.serviceLevels)}</p>
                <p>{JSON.stringify(subscription.plan.licenseTerms)}</p>
                <p className="data-note">
                  Source-code access and intellectual-property rights are not granted unless
                  explicitly included in a separately approved licence.
                </p>
              </>
            ) : (
              <p>No subscription is currently attached to this resort. Contact Castouri support.</p>
            )}
          </section>
          <section className="card">
            <h2>Deployment</h2>
            {account?.deployment ? (
              <>
                <p>
                  {account.deployment.model} · {account.deployment.status}
                </p>
                <p>
                  Application:{" "}
                  {account.deployment.appEndpoint ??
                    (account.deployment.model === "shared"
                      ? "Shared Castouri platform with tenant isolation"
                      : "Provisioning / infrastructure handoff pending")}
                </p>
                <p>Region: {account.deployment.region ?? "Not assigned"}</p>
                <p>Data region: {account.deployment.dataRegion ?? "Not assigned"}</p>
              </>
            ) : (
              <p>Deployment status is not available.</p>
            )}
            <h3>Integration status</h3>
            {Object.entries(account?.integrations ?? {}).map(([name, integration]) => (
              <p key={name}>
                {name}: {integration.configured ? "configured" : "not configured"}
                {integration.credentialsConfigured ? " · credentials saved securely" : ""}
              </p>
            ))}
            {!Object.keys(account?.integrations ?? {}).length && <p>No integrations configured.</p>}
          </section>
          <section className="card">
            <h2>Invoices</h2>
            {account?.invoices.map((invoice) => (
              <div className="invoice-row" key={invoice.id}>
                <div>
                  <strong>{invoice.invoiceNumber}</strong>
                  <span>
                    {invoice.description ?? invoice.chargeType} · {invoice.status}
                  </span>
                  <span>
                    {invoice.currency} {Number(invoice.amount).toFixed(2)} · issued{" "}
                    {new Date(invoice.issuedAt).toLocaleDateString()}
                  </span>
                </div>
                <button
                  className="button secondary"
                  onClick={() => void downloadInvoice(invoice.id, invoice.invoiceNumber)}
                >
                  Download PDF
                </button>
              </div>
            ))}
            {!account?.invoices.length && <p>No invoices yet.</p>}
          </section>
          <section className="card">
            <h2>Request a module, add-on or service</h2>
            <form onSubmit={(event) => void submitRequest(event)}>
              <label>
                Request type
                <select name="requestType" defaultValue="support">
                  <option value="support">Support</option>
                  <option value="module">Additional module</option>
                  <option value="addon">Add-on purchase</option>
                  <option value="customization">Customization / development</option>
                  <option value="renewal">Subscription renewal</option>
                </select>
              </label>
              <label>
                Subject
                <input name="subject" required maxLength={160} />
              </label>
              <label>
                Details (JSON)
                <textarea name="details" rows={4} defaultValue="{}" />
              </label>
              <button className="button" disabled={busy}>
                Submit request
              </button>
            </form>
          </section>
          <section className="card">
            <h2>Support requests</h2>
            {account?.requests.map((request) => (
              <article className="request-item" key={request.id}>
                <strong>{request.subject}</strong>
                <span>
                  {request.requestType} · {request.status} ·{" "}
                  {new Date(request.createdAt).toLocaleDateString()}
                </span>
                {request.adminResponse && <p>{request.adminResponse}</p>}
              </article>
            ))}
            {!account?.requests.length && <p>No requests submitted.</p>}
          </section>
        </div>
      )}
    </main>
  );
}
