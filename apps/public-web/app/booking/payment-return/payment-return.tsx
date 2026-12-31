"use client";

import { useCallback, useEffect, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;

type PaymentStatus = {
  id: string;
  status: string;
  amount: number;
  currency: string;
  booking: {
    id: string;
    reference: string;
    status: string;
    paymentStatus: string;
    total: number;
    currency: string;
    amountDue: number;
  };
};
type StoredPaymentContext = { email: string; phone?: string; resort?: string; domain?: string };
type PaymentProviderOption = {
  provider: "razorpay" | "cashfree" | "stripe";
  environment: string;
  requiresPhone: boolean;
};
type CheckoutResult = { paymentId: string; checkoutUrl: string | null; status: string };

function money(amount: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
}

export default function PaymentReturn({ paymentId }: { paymentId: string }) {
  const [payment, setPayment] = useState<PaymentStatus | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [resortHome, setResortHome] = useState("/");
  const [context, setContext] = useState<StoredPaymentContext | null>(null);
  const [providers, setProviders] = useState<PaymentProviderOption[]>([]);
  const [selectedProvider, setSelectedProvider] = useState("");
  const [startingCheckout, setStartingCheckout] = useState(false);
  const [checkoutNotice, setCheckoutNotice] = useState("");

  const refresh = useCallback(async () => {
    if (!paymentId) {
      setError("Payment reference is missing.");
      setLoading(false);
      return;
    }
    let context: StoredPaymentContext | null = null;
    try {
      const saved = window.sessionStorage.getItem(`castouri-payment-${paymentId}`);
      context = saved ? (JSON.parse(saved) as StoredPaymentContext) : null;
    } catch {
      setError("Could not read the reservation details for this payment.");
      setLoading(false);
      return;
    }
    if (!context?.email) {
      setError("Return to the resort site and check your booking email for the latest status.");
      setLoading(false);
      return;
    }
    setContext(context);
    setResortHome("/");
    setError("");
    try {
      const response = await fetch(`${API}/payments/status/${encodeURIComponent(paymentId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: context.email,
          ...(context.resort ? { resort: context.resort } : {}),
          ...(context.domain ? { domain: context.domain } : {}),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          result && typeof result.message === "string"
            ? result.message
            : `Could not verify payment (${response.status})`,
        );
      }
      const currentPayment = result as PaymentStatus;
      setPayment(currentPayment);
      if (currentPayment.booking.amountDue === 0) {
        window.sessionStorage.removeItem(`castouri-payment-${paymentId}`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not verify payment status.");
    } finally {
      setLoading(false);
    }
  }, [paymentId]);

  useEffect(() => {
    if (!payment || !context || payment.booking.amountDue <= 0) return;
    if (
      !["partial", "partially_refunded", "failed"].includes(payment.booking.paymentStatus) &&
      !(payment.status === "cancelled" && payment.booking.paymentStatus === "pending")
    )
      return;
    const params = new URLSearchParams({
      ...(context.resort ? { resort: context.resort } : {}),
      ...(context.domain ? { domain: context.domain } : {}),
    });
    let active = true;
    void fetch(`${API}/payments/providers?${params}`)
      .then(async (response) => {
        const result = await response.json().catch(() => []);
        if (!response.ok) throw new Error("Could not load payment options.");
        return result as PaymentProviderOption[];
      })
      .then((available) => {
        if (!active) return;
        setProviders(available);
        setSelectedProvider(available[0]?.provider ?? "");
      })
      .catch((reason) => {
        if (active) {
          setCheckoutNotice(
            reason instanceof Error ? reason.message : "Could not load payment options.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [context, payment]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const confirmed = payment?.status === "succeeded";
  const canPayBalance =
    payment !== null &&
    context !== null &&
    payment.booking.amountDue > 0 &&
    (["partial", "partially_refunded", "failed"].includes(payment.booking.paymentStatus) ||
      (payment.status === "cancelled" && payment.booking.paymentStatus === "pending"));

  async function payBalance() {
    if (!payment || !context || !selectedProvider) return;
    if (
      providers.find((provider) => provider.provider === selectedProvider)?.requiresPhone &&
      !context.phone
    ) {
      setCheckoutNotice("A phone number is required to use this payment provider.");
      return;
    }
    setStartingCheckout(true);
    setCheckoutNotice("");
    try {
      const response = await fetch(`${API}/payments/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          bookingId: payment.booking.id,
          email: context.email,
          phone: context.phone,
          provider: selectedProvider,
          option: "balance",
          ...(context.resort ? { resort: context.resort } : {}),
          ...(context.domain ? { domain: context.domain } : {}),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          result && typeof result.message === "string"
            ? result.message
            : `Could not create checkout (${response.status})`,
        );
      }
      const checkout = result as CheckoutResult;
      if (!checkout.checkoutUrl) {
        setCheckoutNotice(
          "The secure payment link is being prepared. Check the payment status again shortly.",
        );
        return;
      }
      window.sessionStorage.setItem(
        `castouri-payment-${checkout.paymentId}`,
        JSON.stringify(context),
      );
      window.location.assign(checkout.checkoutUrl);
    } catch (reason) {
      setCheckoutNotice(
        reason instanceof Error ? reason.message : "Could not start secure checkout.",
      );
    } finally {
      setStartingCheckout(false);
    }
  }

  return (
    <main className="booking-shell">
      <header className="booking-header">
        <a href={resortHome}>Back to the resort</a>
        <span>PAYMENT STATUS</span>
      </header>
      <section className="booking-card booking-confirmation" role="status">
        <p className="site-kicker">SECURE PAYMENT</p>
        <h1>{confirmed ? "Payment confirmed" : "Payment status"}</h1>
        {loading && <p>Checking the payment with the resort…</p>}
        {error && (
          <p className="booking-error" role="alert">
            {error}
          </p>
        )}
        {payment && (
          <>
            <p>
              Reservation <strong>{payment.booking.reference}</strong>
            </p>
            <p>
              {payment.status.replaceAll("_", " ")} · {money(payment.amount, payment.currency)}
            </p>
            {payment.booking.amountDue > 0 && (
              <p>
                Outstanding balance: {money(payment.booking.amountDue, payment.booking.currency)}
              </p>
            )}
            {!confirmed && (
              <p>
                The provider redirect does not confirm payment. The resort will update this status
                after the verified payment notification is received.
              </p>
            )}
          </>
        )}
        {canPayBalance && (
          <section className="booking-card booking-payment-options">
            <h2>Pay the remaining balance</h2>
            {providers.length > 0 ? (
              <>
                <label>
                  Payment provider
                  <select
                    value={selectedProvider}
                    onChange={(event) => setSelectedProvider(event.target.value)}
                  >
                    {providers.map((provider) => (
                      <option key={provider.provider} value={provider.provider}>
                        {provider.provider} · {provider.environment}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="booking-primary"
                  disabled={startingCheckout}
                  onClick={() => void payBalance()}
                >
                  {startingCheckout ? "Preparing checkout…" : "Continue to secure checkout"}
                </button>
              </>
            ) : (
              <p>Loading payment providers…</p>
            )}
            {checkoutNotice && <p role="alert">{checkoutNotice}</p>}
          </section>
        )}
        {!loading && (
          <button
            className="booking-primary"
            onClick={() => {
              setLoading(true);
              void refresh();
            }}
          >
            Check status again
          </button>
        )}
        <a className="booking-primary" href={resortHome}>
          Return to the resort
        </a>
      </section>
    </main>
  );
}
