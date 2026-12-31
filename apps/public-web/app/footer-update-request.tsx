"use client";

import { FormEvent } from "react";

export default function FooterUpdateRequest({
  resortName,
  contactEmail,
}: {
  resortName: string;
  contactEmail: string;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const query = new URLSearchParams({
      subject: `Updates from ${resortName}`,
      body: `Please send resort updates to ${email}.`,
    });
    window.location.href = `mailto:${contactEmail}?${query.toString()}`;
  }

  return (
    <form className="site-footer-signup" onSubmit={submit} aria-label="Request resort updates">
      <label className="site-visually-hidden" htmlFor="footer-updates-email">
        Your email address
      </label>
      <input
        id="footer-updates-email"
        name="email"
        type="email"
        placeholder="Your email address"
        autoComplete="email"
        required
      />
      <button type="submit">
        Request updates <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}
