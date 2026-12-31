"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;

type PublicConfig = {
  enabled: boolean;
  consentText: string;
  retentionDays: number;
  supportedLanguages: string[];
};
type ChatMessage = { role: "user" | "assistant"; content: string; createdAt?: string };
type ConversationResult = {
  status: string;
  messages: ChatMessage[];
};

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result.message === "string" ? result.message : "";
    throw new Error(message || `Concierge request failed (${response.status})`);
  }
  return result as T;
}

export default function ConciergeWidget({ resortSlug }: { resortSlug: string }) {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loadError, setLoadError] = useState("");
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [message, setMessage] = useState("");
  const [consent, setConsent] = useState(false);
  const [language, setLanguage] = useState("en");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkoutUrl, setCheckoutUrl] = useState("");
  const [handoffUrl, setHandoffUrl] = useState("");
  const [handoffMessage, setHandoffMessage] = useState("");

  const requestContext = useMemo<Record<string, string>>(() => {
    const context: Record<string, string> = { resort: resortSlug };
    if (typeof window !== "undefined") {
      context.domain = window.location.host;
      if (!["localhost", "127.0.0.1", "::1"].includes(window.location.hostname)) {
        delete context.resort;
      }
    }
    return context;
  }, [resortSlug]);
  const storageKey = `castouri-concierge:${resortSlug}`;

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(requestContext);
    void request<PublicConfig>(`/ai-concierge/public-config?${params}`)
      .then((result) => {
        if (!active) return;
        setConfig(result);
        const browserLanguage = navigator.language || "en";
        setLanguage(
          result.supportedLanguages.find(
            (item) => item.toLowerCase() === browserLanguage.toLowerCase(),
          ) ??
            result.supportedLanguages.find(
              (item) =>
                item.split("-")[0].toLowerCase() === browserLanguage.split("-")[0].toLowerCase(),
            ) ??
            result.supportedLanguages[0] ??
            "en",
        );
      })
      .catch((reason) => {
        if (active)
          setLoadError(reason instanceof Error ? reason.message : "Concierge is unavailable");
      });
    return () => {
      active = false;
    };
  }, [requestContext]);

  useEffect(() => {
    if (!config?.enabled) return;
    const savedToken = window.sessionStorage.getItem(storageKey);
    if (!savedToken) return;
    let active = true;
    void request<ConversationResult>(
      `/ai-concierge/conversations/${encodeURIComponent(savedToken)}`,
    )
      .then((result) => {
        if (!active) return;
        setToken(savedToken);
        setMessages(result.messages);
      })
      .catch(() => {
        window.sessionStorage.removeItem(storageKey);
      });
    return () => {
      active = false;
    };
  }, [config?.enabled, storageKey]);

  async function startConversation() {
    if (!config || !consent) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ token: string }>("/ai-concierge/conversations", "POST", {
        ...requestContext,
        consent: true,
      });
      setToken(result.token);
      window.sessionStorage.setItem(storageKey, result.token);
      setMessages([]);
      setCheckoutUrl("");
      setHandoffUrl("");
      setHandoffMessage("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start the conversation");
    } finally {
      setBusy(false);
    }
  }

  async function send(event: { preventDefault: () => void }, allowCheckout = false) {
    event.preventDefault();
    const submitted = allowCheckout
      ? "I would like to continue to secure booking checkout."
      : message.trim();
    if (!token || !submitted || busy) return;
    setBusy(true);
    setError("");
    setCheckoutUrl("");
    setHandoffUrl("");
    const userMessage: ChatMessage = { role: "user", content: submitted };
    setMessages((current) => [...current, userMessage]);
    setMessage("");
    try {
      const result = await request<{ message: string; checkoutUrl?: string }>(
        `/ai-concierge/conversations/${encodeURIComponent(token)}/messages`,
        "POST",
        { message: submitted, locale: language, ...(allowCheckout ? { allowCheckout: true } : {}) },
      );
      setMessages((current) => [...current, { role: "assistant", content: result.message }]);
      setCheckoutUrl(result.checkoutUrl ?? "");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? `${reason.message}. Your message may still be in the conversation history.`
          : "No reply was received; your message may still be in the conversation history.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function escalate() {
    if (!token || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{
        message: string;
        handoffUrl: string | null;
      }>(`/ai-concierge/conversations/${encodeURIComponent(token)}/escalate`, "POST", {
        reason: "Guest requested reception handoff",
      });
      setHandoffMessage(result.message);
      setHandoffUrl(result.handoffUrl ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not contact reception");
    } finally {
      setBusy(false);
    }
  }

  async function deleteConversation() {
    if (!token || busy) return;
    setBusy(true);
    setError("");
    try {
      await request(`/ai-concierge/conversations/${encodeURIComponent(token)}`, "DELETE");
      window.sessionStorage.removeItem(storageKey);
      setToken("");
      setMessages([]);
      setCheckoutUrl("");
      setHandoffUrl("");
      setHandoffMessage("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete the conversation");
    } finally {
      setBusy(false);
    }
  }

  if (!config?.enabled && !loadError) return null;

  return (
    <div className="concierge-widget">
      <button
        className="concierge-toggle"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Close concierge" : "Ask our AI concierge"}
      </button>
      {open && (
        <section className="concierge-panel" aria-label="AI concierge">
          <header className="concierge-header">
            <div>
              <span>RESORT CONCIERGE</span>
              <h2>How can we help?</h2>
            </div>
            <button type="button" aria-label="Close concierge" onClick={() => setOpen(false)}>
              ×
            </button>
          </header>
          {loadError && (
            <p className="concierge-error" role="alert">
              {loadError}
            </p>
          )}
          {!token && config?.enabled && (
            <div className="concierge-consent">
              <p>{config.consentText}</p>
              <p>
                Conversations are kept for up to {config.retentionDays} days. The assistant cannot
                confirm a reservation or payment.
              </p>
              {config.supportedLanguages.length > 1 && (
                <label>
                  Language
                  <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                    {config.supportedLanguages.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="concierge-consent-check">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                <span>I agree to the conversation processing and retention terms above.</span>
              </label>
              <button
                type="button"
                disabled={!consent || busy}
                onClick={() => void startConversation()}
              >
                {busy ? "Starting..." : "Start conversation"}
              </button>
            </div>
          )}
          {token && (
            <>
              <div className="concierge-messages" aria-live="polite">
                {!messages.length && (
                  <p className="concierge-empty">
                    Ask about rooms, resort facilities, policies, activities or travel information.
                  </p>
                )}
                {messages.map((item, index) => (
                  <p className={`concierge-message ${item.role}`} key={`${index}-${item.role}`}>
                    {item.content}
                  </p>
                ))}
                {busy && <p className="concierge-thinking">The concierge is checking...</p>}
              </div>
              {checkoutUrl && (
                <a className="concierge-checkout" href={checkoutUrl}>
                  Continue to secure booking
                </a>
              )}
              {handoffMessage && (
                <p className="concierge-handoff" role="status">
                  {handoffMessage}
                  {handoffUrl && (
                    <>
                      {" "}
                      <a href={handoffUrl} target="_blank" rel="noreferrer">
                        Open contact channel
                      </a>
                    </>
                  )}
                </p>
              )}
              <form className="concierge-form" onSubmit={(event) => void send(event)}>
                <textarea
                  aria-label="Message"
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  maxLength={1200}
                  placeholder="Write your question..."
                  required
                />
                <button type="submit" disabled={busy || !message.trim()}>
                  Send
                </button>
              </form>
              {messages.length > 0 && (
                <button
                  className="concierge-secondary"
                  type="button"
                  disabled={busy}
                  onClick={(event) => void send(event, true)}
                >
                  Start secure checkout
                </button>
              )}
              <div className="concierge-footer-actions">
                <button type="button" disabled={busy} onClick={() => void escalate()}>
                  Talk to reception
                </button>
                <button type="button" disabled={busy} onClick={() => void deleteConversation()}>
                  Delete conversation
                </button>
              </div>
            </>
          )}
          {error && (
            <p className="concierge-error" role="alert">
              {error}
            </p>
          )}
          <small className="concierge-disclaimer">
            AI responses may be inaccurate. Verify live availability and pricing in secure checkout.
          </small>
        </section>
      )}
    </div>
  );
}
