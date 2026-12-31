"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Api = <T>(
  path: string,
  method?: string,
  data?: unknown,
  extraHeaders?: Record<string, string>,
) => Promise<T>;
type ConciergeConfig = {
  provider: string;
  model: string;
  enabled: boolean;
  hasApiKey: boolean;
  systemPrompt: string;
  supportedLanguages: string[];
  consentText: string;
  handoffWhatsapp: string;
  handoffEmail: string;
  handoffPhone: string;
  retentionDays: number;
  inputCostPerMillion: number | null;
  outputCostPerMillion: number | null;
};
type KnowledgeEntry = {
  id: string;
  title: string;
  category: string;
  locale: string;
  content: string;
  active: boolean;
};
type Conversation = {
  id: string;
  status: string;
  consentAt: string;
  createdAt: string;
  lastActivityAt: string;
  _count: { messages: number; escalations: number };
  messages: Array<{ content: string; role: string; createdAt: string }>;
};
type ConversationDetail = {
  id: string;
  status: string;
  consentAt: string;
  consentTextSnapshot: string;
  createdAt: string;
  messages: Array<{ id: string; role: string; content: string; createdAt: string }>;
};
type Escalation = {
  id: string;
  reason: string | null;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
  conversation: { id: string; status: string; _count: { messages: number } };
};
type Usage = {
  days: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number | null;
  models: string[];
  daily: Array<{
    date: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCost: number;
  }>;
};

const EMPTY_CONFIG: ConciergeConfig = {
  provider: "openai",
  model: "gpt-4.1-mini",
  enabled: false,
  hasApiKey: false,
  systemPrompt: "",
  supportedLanguages: ["en"],
  consentText: "",
  handoffWhatsapp: "",
  handoffEmail: "",
  handoffPhone: "",
  retentionDays: 30,
  inputCostPerMillion: null,
  outputCostPerMillion: null,
};
const CATEGORIES = [
  "general",
  "room",
  "amenity",
  "facility",
  "restaurant",
  "activity",
  "location",
  "policy",
  "faq",
  "offer",
  "travel",
];

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

function formatCost(value: number | null) {
  return value === null ? "Not configured" : `$${value.toFixed(6)} USD`;
}

export default function AiConciergeAdmin({ api, canManage }: { api: Api; canManage: boolean }) {
  const [config, setConfig] = useState<ConciergeConfig>(EMPTY_CONFIG);
  const [knowledge, setKnowledge] = useState<KnowledgeEntry[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversation, setConversation] = useState<ConversationDetail | null>(null);
  const [escalations, setEscalations] = useState<Escalation[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [editingKnowledge, setEditingKnowledge] = useState<KnowledgeEntry | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      const [loadedConfig, loadedKnowledge, loadedConversations, loadedEscalations, loadedUsage] =
        await Promise.all([
          api<ConciergeConfig>("/resort-operations/ai-concierge/config"),
          api<KnowledgeEntry[]>("/resort-operations/ai-concierge/knowledge"),
          api<Conversation[]>("/resort-operations/ai-concierge/conversations"),
          api<Escalation[]>("/resort-operations/ai-concierge/escalations"),
          api<Usage>("/resort-operations/ai-concierge/usage"),
        ]);
      setConfig(loadedConfig);
      setKnowledge(loadedKnowledge);
      setConversations(loadedConversations);
      setEscalations(loadedEscalations);
      setUsage(loadedUsage);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load concierge settings");
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function saveConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api<ConciergeConfig>("/resort-operations/ai-concierge/config", "PUT", {
        ...config,
        supportedLanguages: config.supportedLanguages,
        apiKey,
        clearApiKey,
      });
      setConfig(saved);
      setApiKey("");
      setClearApiKey(false);
      setNotice("AI concierge configuration saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save concierge settings");
    } finally {
      setBusy(false);
    }
  }

  async function saveKnowledge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingKnowledge) return;
    setBusy(true);
    setError("");
    setNotice("");
    const { id, ...body } = editingKnowledge;
    try {
      await api(
        id
          ? `/resort-operations/ai-concierge/knowledge/${encodeURIComponent(id)}`
          : "/resort-operations/ai-concierge/knowledge",
        id ? "PATCH" : "POST",
        body,
      );
      setEditingKnowledge(null);
      await refresh();
      setNotice("Knowledge entry saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save knowledge entry");
    } finally {
      setBusy(false);
    }
  }

  async function deleteKnowledge(entry: KnowledgeEntry) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(
        `/resort-operations/ai-concierge/knowledge/${encodeURIComponent(entry.id)}`,
        "DELETE",
      );
      await refresh();
      setNotice("Knowledge entry deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete knowledge entry");
    } finally {
      setBusy(false);
    }
  }

  async function openConversation(id: string) {
    setError("");
    try {
      setConversation(
        await api<ConversationDetail>(
          `/resort-operations/ai-concierge/conversations/${encodeURIComponent(id)}`,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load conversation");
    }
  }

  async function deleteConversation(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(
        `/resort-operations/ai-concierge/conversations/${encodeURIComponent(id)}`,
        "DELETE",
      );
      setConversation(null);
      await refresh();
      setNotice("Conversation and its retained data deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete conversation");
    } finally {
      setBusy(false);
    }
  }

  async function updateEscalation(item: Escalation, status: "open" | "resolved") {
    setBusy(true);
    setError("");
    try {
      await api(
        `/resort-operations/ai-concierge/escalations/${encodeURIComponent(item.id)}`,
        "PATCH",
        { status },
      );
      await refresh();
      setNotice(`Escalation marked ${status}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update escalation");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ops-ai-concierge">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">PROVIDER & SAFETY</p>
            <h2>AI concierge configuration</h2>
            <p>Uses the OpenAI Responses API with server-side booking tools.</p>
          </div>
          <span
            className={`ops-badge ${config.enabled && config.hasApiKey ? "status-active" : "status-pending"}`}
          >
            {config.enabled && config.hasApiKey ? "Enabled" : "Not live"}
          </span>
        </div>
        <form className="ops-ai-config" onSubmit={(event) => void saveConfig(event)}>
          <label>
            Provider
            <select
              value={config.provider}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, provider: event.target.value })}
            >
              <option value="openai">OpenAI Responses API</option>
            </select>
          </label>
          <label>
            Model identifier
            <input
              value={config.model}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, model: event.target.value })}
              required
            />
          </label>
          <label>
            Provider API key
            <input
              type="password"
              autoComplete="new-password"
              value={apiKey}
              disabled={!canManage}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                config.hasApiKey ? "Key stored securely; leave blank to keep" : "Enter provider key"
              }
            />
            <small>
              {config.hasApiKey
                ? "A key is stored encrypted and never returned."
                : "Requires AI_CREDENTIALS_ENCRYPTION_KEY in the API environment."}
            </small>
          </label>
          {canManage && config.hasApiKey && (
            <label className="ops-ai-checkbox">
              <input
                type="checkbox"
                checked={clearApiKey}
                onChange={(event) => setClearApiKey(event.target.checked)}
              />
              Clear stored provider key
            </label>
          )}
          <label className="ops-ai-checkbox">
            <input
              type="checkbox"
              checked={config.enabled}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, enabled: event.target.checked })}
            />
            Enable public concierge
          </label>
          <label>
            Supported languages
            <input
              value={config.supportedLanguages.join(", ")}
              disabled={!canManage}
              onChange={(event) =>
                setConfig({
                  ...config,
                  supportedLanguages: event.target.value
                    .split(",")
                    .map((language) => language.trim())
                    .filter(Boolean),
                })
              }
              placeholder="en, fr, es"
            />
          </label>
          <label>
            Conversation retention (days)
            <input
              type="number"
              min="1"
              max="365"
              value={config.retentionDays}
              disabled={!canManage}
              onChange={(event) =>
                setConfig({ ...config, retentionDays: Number(event.target.value) })
              }
            />
          </label>
          <label>
            WhatsApp reception number (E.164)
            <input
              value={config.handoffWhatsapp}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, handoffWhatsapp: event.target.value })}
              placeholder="+15551234567"
            />
          </label>
          <label>
            Reception email
            <input
              type="email"
              value={config.handoffEmail}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, handoffEmail: event.target.value })}
            />
          </label>
          <label>
            Reception phone
            <input
              type="tel"
              value={config.handoffPhone}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, handoffPhone: event.target.value })}
            />
          </label>
          <label>
            Input cost per million tokens (USD)
            <input
              type="number"
              min="0"
              step="0.000001"
              value={config.inputCostPerMillion ?? ""}
              disabled={!canManage}
              onChange={(event) =>
                setConfig({
                  ...config,
                  inputCostPerMillion:
                    event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            Output cost per million tokens (USD)
            <input
              type="number"
              min="0"
              step="0.000001"
              value={config.outputCostPerMillion ?? ""}
              disabled={!canManage}
              onChange={(event) =>
                setConfig({
                  ...config,
                  outputCostPerMillion:
                    event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </label>
          <label className="ops-ai-wide">
            Resort prompt guidance
            <textarea
              value={config.systemPrompt}
              maxLength={5000}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, systemPrompt: event.target.value })}
              placeholder="Property-specific tone and guidance. Safety rules remain enforced by the platform."
            />
          </label>
          <label className="ops-ai-wide">
            Guest consent statement
            <textarea
              value={config.consentText}
              maxLength={800}
              disabled={!canManage}
              onChange={(event) => setConfig({ ...config, consentText: event.target.value })}
              placeholder="Leave blank to use the standard consent statement."
            />
          </label>
          {canManage && (
            <div className="ops-ai-wide">
              <button className="ops-button" disabled={busy}>
                {busy ? "Saving..." : "Save concierge configuration"}
              </button>
            </div>
          )}
        </form>
      </section>

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">KNOWLEDGE BASE</p>
            <h2>Resort knowledge entries</h2>
            <p>
              Published website content and live room data are also searchable by the assistant.
            </p>
          </div>
          {canManage && (
            <button
              className="ops-button quiet"
              onClick={() =>
                setEditingKnowledge({
                  id: "",
                  title: "",
                  category: "general",
                  locale: "en",
                  content: "",
                  active: true,
                })
              }
            >
              Add knowledge
            </button>
          )}
        </div>
        {editingKnowledge && (
          <form className="ops-ai-config" onSubmit={(event) => void saveKnowledge(event)}>
            <label>
              Title
              <input
                value={editingKnowledge.title}
                disabled={!canManage}
                onChange={(event) =>
                  setEditingKnowledge({ ...editingKnowledge, title: event.target.value })
                }
                required
                maxLength={180}
              />
            </label>
            <label>
              Category
              <select
                value={editingKnowledge.category}
                disabled={!canManage}
                onChange={(event) =>
                  setEditingKnowledge({ ...editingKnowledge, category: event.target.value })
                }
              >
                {CATEGORIES.map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
            </label>
            <label>
              Language
              <input
                value={editingKnowledge.locale}
                disabled={!canManage}
                onChange={(event) =>
                  setEditingKnowledge({ ...editingKnowledge, locale: event.target.value })
                }
                required
              />
            </label>
            <label className="ops-ai-wide">
              Content
              <textarea
                value={editingKnowledge.content}
                disabled={!canManage}
                onChange={(event) =>
                  setEditingKnowledge({ ...editingKnowledge, content: event.target.value })
                }
                required
                maxLength={12000}
              />
            </label>
            <label className="ops-ai-checkbox">
              <input
                type="checkbox"
                checked={editingKnowledge.active}
                disabled={!canManage}
                onChange={(event) =>
                  setEditingKnowledge({ ...editingKnowledge, active: event.target.checked })
                }
              />
              Active
            </label>
            {canManage && (
              <div className="ops-ai-actions">
                <button className="ops-button" disabled={busy}>
                  Save entry
                </button>
                <button
                  className="ops-button quiet"
                  type="button"
                  onClick={() => setEditingKnowledge(null)}
                >
                  Cancel
                </button>
              </div>
            )}
          </form>
        )}
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Entry</th>
                <th>Category</th>
                <th>Language</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {knowledge.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <strong>{entry.title}</strong>
                    <small>{entry.content.slice(0, 110)}</small>
                  </td>
                  <td>{entry.category}</td>
                  <td>{entry.locale}</td>
                  <td>{entry.active ? "Active" : "Inactive"}</td>
                  <td>
                    {canManage && (
                      <div className="ops-ai-actions">
                        <button
                          className="ops-button quiet"
                          onClick={() => setEditingKnowledge(entry)}
                        >
                          Edit
                        </button>
                        <button
                          className="ops-danger"
                          disabled={busy}
                          onClick={() => void deleteKnowledge(entry)}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!knowledge.length && (
                <tr>
                  <td className="ops-empty" colSpan={5}>
                    No custom knowledge entries yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">RECEPTION HANDOFF</p>
            <h2>Escalations</h2>
            <p>Requests created by guests who asked to speak with reception.</p>
          </div>
        </div>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Created</th>
                <th>Status</th>
                <th>Reason</th>
                <th>Conversation</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {escalations.map((item) => (
                <tr key={item.id}>
                  <td>{formatDate(item.createdAt)}</td>
                  <td>
                    <span className={`ops-badge status-${item.status}`}>{item.status}</span>
                  </td>
                  <td>{item.reason || "Guest requested reception"}</td>
                  <td>{item.conversation._count.messages} messages</td>
                  <td>
                    {canManage && (
                      <button
                        className="ops-button quiet"
                        disabled={busy}
                        onClick={() =>
                          void updateEscalation(
                            item,
                            item.status === "resolved" ? "open" : "resolved",
                          )
                        }
                      >
                        {item.status === "resolved" ? "Reopen" : "Resolve"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!escalations.length && (
                <tr>
                  <td className="ops-empty" colSpan={5}>
                    No reception escalations.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">PRIVACY & HISTORY</p>
            <h2>Recent conversations</h2>
            <p>
              Consent is recorded; conversation content is deleted automatically after the
              configured retention period.
            </p>
          </div>
        </div>
        <div className="ops-ai-conversation-layout">
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Status</th>
                  <th>Messages</th>
                  <th>Latest activity</th>
                </tr>
              </thead>
              <tbody>
                {conversations.map((item) => (
                  <tr
                    key={item.id}
                    tabIndex={0}
                    onClick={() => void openConversation(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void openConversation(item.id);
                    }}
                  >
                    <td>{formatDate(item.createdAt)}</td>
                    <td>{item.status}</td>
                    <td>{item._count.messages}</td>
                    <td>{formatDate(item.lastActivityAt)}</td>
                  </tr>
                ))}
                {!conversations.length && (
                  <tr>
                    <td className="ops-empty" colSpan={4}>
                      No retained conversations.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {conversation && (
            <aside className="ops-ai-transcript">
              <div className="ops-card-heading">
                <div>
                  <p className="ops-kicker">CONSENTED TRANSCRIPT</p>
                  <h2>Conversation</h2>
                  <small>{formatDate(conversation.consentAt)}</small>
                </div>
                <button className="ops-button quiet" onClick={() => setConversation(null)}>
                  Close
                </button>
              </div>
              <p className="ops-ai-consent-copy">{conversation.consentTextSnapshot}</p>
              <div className="ops-ai-transcript-messages">
                {conversation.messages.map((item) => (
                  <article key={item.id}>
                    <strong>{item.role}</strong>
                    <p>{item.content}</p>
                    <small>{formatDate(item.createdAt)}</small>
                  </article>
                ))}
              </div>
              {canManage && (
                <button
                  className="ops-danger"
                  disabled={busy}
                  onClick={() => void deleteConversation(conversation.id)}
                >
                  Delete conversation data
                </button>
              )}
            </aside>
          )}
        </div>
      </section>

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">USAGE & COST</p>
            <h2>Provider usage — last {usage?.days ?? 30} days</h2>
            <p>
              Cost is estimated from token counts and the rates configured above; it is not provider
              billing data.
            </p>
          </div>
          <button className="ops-button quiet" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
        <div className="ops-metric-grid">
          <div>
            <span>Provider requests</span>
            <strong>{usage?.requests ?? 0}</strong>
          </div>
          <div>
            <span>Input tokens</span>
            <strong>{usage?.inputTokens.toLocaleString() ?? 0}</strong>
          </div>
          <div>
            <span>Output tokens</span>
            <strong>{usage?.outputTokens.toLocaleString() ?? 0}</strong>
          </div>
          <div>
            <span>Estimated cost</span>
            <strong>{formatCost(usage?.estimatedCost ?? null)}</strong>
          </div>
        </div>
        <p className="ops-muted">Models: {usage?.models.join(", ") || "No usage yet"}</p>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Requests</th>
                <th>Input tokens</th>
                <th>Output tokens</th>
                <th>Estimated cost</th>
              </tr>
            </thead>
            <tbody>
              {(usage?.daily ?? []).map((item) => (
                <tr key={item.date}>
                  <td>{item.date}</td>
                  <td>{item.requests}</td>
                  <td>{item.inputTokens.toLocaleString()}</td>
                  <td>{item.outputTokens.toLocaleString()}</td>
                  <td>{formatCost(item.estimatedCost)}</td>
                </tr>
              ))}
              {!usage?.daily.length && (
                <tr>
                  <td className="ops-empty" colSpan={5}>
                    No provider usage recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
