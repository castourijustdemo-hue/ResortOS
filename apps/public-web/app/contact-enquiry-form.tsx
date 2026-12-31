"use client";

import { FormEvent, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;

export default function ContactEnquiryForm({ resortSlug }: { resortSlug: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch(`${API}/crm/enquiries/public`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resortSlug,
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          email: form.get("email"),
          phone: form.get("phone"),
          subject: form.get("subject"),
          message: form.get("message"),
          marketingConsent: form.get("marketingConsent") === "on",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          typeof result.message === "string" ? result.message : "Could not send your enquiry.",
        );
      }
      formElement.reset();
      setMessage(result.message ?? "Your enquiry has been sent.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send your enquiry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="site-enquiry-form" onSubmit={(event) => void submit(event)}>
      <div>
        <label>
          First name
          <input name="firstName" autoComplete="given-name" maxLength={100} required />
        </label>
        <label>
          Last name
          <input name="lastName" autoComplete="family-name" maxLength={100} required />
        </label>
      </div>
      <div>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
        <label>
          Phone
          <input name="phone" type="tel" autoComplete="tel" maxLength={40} />
        </label>
      </div>
      <label>
        Subject
        <input name="subject" maxLength={180} placeholder="How can we help?" />
      </label>
      <label>
        Message
        <textarea name="message" rows={5} maxLength={5000} required />
      </label>
      <label className="site-enquiry-consent">
        <input name="marketingConsent" type="checkbox" />
        <span>I agree to receive occasional resort news and offers.</span>
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "Sending…" : "Send enquiry"}
      </button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
