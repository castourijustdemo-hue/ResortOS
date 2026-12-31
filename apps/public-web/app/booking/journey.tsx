"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;

type RatePlan = {
  id: string;
  name: string;
  currency: string;
  mealPlan: string;
  cancellationPolicy: string;
  quote: { subtotal: number; tax: number; total: number };
};
type RoomType = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  bedConfiguration: string | null;
  maxOccupancy: number;
  availableRooms: number;
  amenities: Array<{ id: string; name: string }>;
  ratePlans: RatePlan[];
};
type OptionalService = { id: string; name: string; price: number; currency: string };
type Availability = {
  resort: { name: string; slug: string; currency: string };
  stay: { nights: number; checkIn: string; checkOut: string };
  bookingSettings: { childrenRequireAges: boolean; cancellationPolicy: string };
  roomTypes: RoomType[];
  services: OptionalService[];
};
type Quote = {
  currency: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  cancellationPolicy: string;
  lines: Array<{
    roomTypeName: string;
    ratePlanName: string;
    quantity: number;
    subtotal: number;
    nightlyRates: Array<{ date: string; amount: number }>;
  }>;
  services: Array<{ name: string; quantity: number; subtotal: number }>;
  couponCode: string | null;
};
type Hold = {
  id: string;
  expiresAt: string;
  roomCount: number;
  stay: { checkIn: string; checkOut: string };
  resort: { name: string; slug: string };
  price: Quote;
};
type Reservation = {
  bookingId: string;
  reference: string;
  status: string;
  paymentStatus: string;
  currency: string;
  total: number;
  paymentRequired: boolean;
  message: string;
  guestPortalUrl: string;
};
type PaymentProviderOption = {
  provider: "razorpay" | "cashfree" | "stripe";
  environment: string;
  supportsAdvance: boolean;
  requiresPhone: boolean;
};
type CheckoutResult = {
  paymentId: string;
  status: string;
  checkoutUrl: string | null;
};
type Selection = { ratePlanId: string; quantity: number };

function localDate(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function validDateParam(value: string | undefined, fallback: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : fallback;
}

function validCountParam(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= max ? parsed : fallback;
}

function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
}

function imageUrl(value: string | null): string | undefined {
  if (!value) return undefined;
  if (value.startsWith("/")) return value;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result.message === "string" ? result.message : "";
    const correlationId =
      result &&
      typeof result.correlationId === "string" &&
      result.correlationId !== "missing" &&
      result.correlationId.trim()
        ? result.correlationId
        : "";
    const reference =
      response.status >= 500 && correlationId ? ` (Reference: ${correlationId})` : "";
    throw new Error(`${message || `Booking request failed (${response.status})`}${reference}`);
  }
  return result as T;
}

export default function BookingJourney({
  resortSlug,
  holdId,
  initialCheckIn,
  initialCheckOut,
  initialAdults,
  initialChildren,
  initialRooms,
}: {
  resortSlug?: string;
  holdId?: string;
  initialCheckIn?: string;
  initialCheckOut?: string;
  initialAdults?: string;
  initialChildren?: string;
  initialRooms?: string;
}) {
  const [checkIn, setCheckIn] = useState(() => validDateParam(initialCheckIn, localDate(1)));
  const [checkOut, setCheckOut] = useState(() => validDateParam(initialCheckOut, localDate(2)));
  const [adults, setAdults] = useState(() => validCountParam(initialAdults, 2, 20) || 1);
  const [children, setChildren] = useState(() => validCountParam(initialChildren, 0, 10));
  const [rooms] = useState(() => validCountParam(initialRooms, 1, 5) || 1);
  const [childAges, setChildAges] = useState<number[]>([]);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [selection, setSelection] = useState<Record<string, Selection>>({});
  const [services, setServices] = useState<string[]>([]);
  const [couponCode, setCouponCode] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [hold, setHold] = useState<Hold | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [guest, setGuest] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    country: "",
    preferredLanguage: "",
    marketingConsent: false,
  });
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [stage, setStage] = useState<"search" | "rooms" | "review" | "guest" | "complete">(
    "search",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [holdKey, setHoldKey] = useState("");
  const [completionKey, setCompletionKey] = useState("");
  const [paymentProviders, setPaymentProviders] = useState<PaymentProviderOption[]>([]);
  const [providerLoading, setProviderLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState("");
  const [paymentOption, setPaymentOption] = useState<"full" | "advance">("full");
  const [paymentAttemptKey, setPaymentAttemptKey] = useState("");

  const requestContext = useMemo(
    () => ({
      ...(resortSlug ? { resort: resortSlug } : {}),
      ...(!resortSlug && typeof window !== "undefined" ? { domain: window.location.host } : {}),
    }),
    [resortSlug],
  );
  const selectedRooms =
    availability?.roomTypes
      .map((type) => {
        const current = selection[type.id];
        return current && current.quantity > 0
          ? {
              roomTypeId: type.id,
              ratePlanId: current.ratePlanId,
              quantity: current.quantity,
            }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null) ?? [];
  const selectedServices = services.map((serviceId) => ({ serviceId, quantity: 1 }));

  useEffect(() => {
    if (stage !== "complete" || !reservation) return;
    let active = true;
    setProviderLoading(true);
    const params = new URLSearchParams(requestContext);
    void request<PaymentProviderOption[]>(`/payments/providers?${params}`)
      .then((providers) => {
        if (!active) return;
        setPaymentProviders(providers);
        setSelectedProvider(providers[0]?.provider ?? "");
      })
      .catch((reason) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Could not load payment options");
        }
      })
      .finally(() => {
        if (active) setProviderLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestContext, reservation, stage]);

  useEffect(() => {
    if (!hold) return;
    const updateRemaining = () => {
      setRemainingSeconds(
        Math.max(0, Math.ceil((new Date(hold.expiresAt).getTime() - Date.now()) / 1000)),
      );
    };
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [hold]);

  useEffect(() => {
    if (!holdId) return;
    let active = true;
    const params = new URLSearchParams(requestContext);
    void request<Hold>(`/booking/holds/${encodeURIComponent(holdId)}?${params}`)
      .then((result) => {
        if (!active) return;
        setHold(result);
        setQuote(result.price);
        setCheckIn(result.stay.checkIn);
        setCheckOut(result.stay.checkOut);
        setStage("guest");
      })
      .catch((reason) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Could not load the room hold");
        }
      });
    return () => {
      active = false;
    };
  }, [holdId, requestContext]);

  function bookingBody() {
    return {
      ...requestContext,
      checkIn,
      checkOut,
      adults,
      children,
      childAges,
      selections: selectedRooms,
      services: selectedServices,
      ...(couponCode.trim() ? { couponCode: couponCode.trim() } : {}),
    };
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setAvailability(null);
    setQuote(null);
    setSelection({});
    try {
      const params = new URLSearchParams({
        checkIn,
        checkOut,
        adults: String(adults),
        children: String(children),
        rooms: String(rooms),
        childAges: childAges.join(","),
        ...(resortSlug ? { resort: resortSlug } : { domain: window.location.host }),
      });
      const result = await request<Availability>(`/booking/availability?${params}`);
      setAvailability(result);
      setSelection(
        Object.fromEntries(
          result.roomTypes.map((type) => [
            type.id,
            { ratePlanId: type.ratePlans[0]?.id ?? "", quantity: 0 },
          ]),
        ),
      );
      setServices([]);
      setStage("rooms");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not search availability");
    } finally {
      setBusy(false);
    }
  }

  async function reviewPrice() {
    if (!selectedRooms.length) {
      setError("Choose at least one available room and rate plan.");
      return false;
    }
    setBusy(true);
    setError("");
    try {
      const result = await request<Quote>("/booking/quote", "POST", bookingBody());
      setQuote(result);
      setStage("review");
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not calculate the booking total");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function placeHold() {
    setBusy(true);
    setError("");
    try {
      const key = holdKey || newIdempotencyKey();
      setHoldKey(key);
      const result = await request<Hold>("/booking/holds", "POST", bookingBody(), {
        "Idempotency-Key": key,
      });
      setHold(result);
      setQuote(result.price);
      setStage("guest");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not hold the selected rooms");
    } finally {
      setBusy(false);
    }
  }

  async function releaseHold() {
    if (!hold) return;
    setBusy(true);
    setError("");
    try {
      await request(
        `/booking/holds/${encodeURIComponent(hold.id)}/release`,
        "POST",
        requestContext,
      );
      setHold(null);
      setHoldKey("");
      setStage(availability ? "rooms" : "search");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not release the room hold");
    } finally {
      setBusy(false);
    }
  }

  async function complete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hold || remainingSeconds <= 0) {
      setError("Your room hold has expired. Search again to check availability.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const key = completionKey || newIdempotencyKey();
      setCompletionKey(key);
      const result = await request<Reservation>(
        "/booking/complete",
        "POST",
        {
          ...requestContext,
          holdId: hold.id,
          guest,
          termsAccepted,
        },
        { "Idempotency-Key": key },
      );
      setReservation(result);
      setStage("complete");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the reservation");
    } finally {
      setBusy(false);
    }
  }

  async function startPayment() {
    if (!reservation || !selectedProvider) return;
    if (
      paymentProviders.find((item) => item.provider === selectedProvider)?.requiresPhone &&
      !guest.phone.trim()
    ) {
      setError("Enter a phone number to use this payment provider.");
      return;
    }
    setBusy(true);
    setError("");
    const key = paymentAttemptKey || newIdempotencyKey();
    setPaymentAttemptKey(key);
    try {
      const result = await request<CheckoutResult>(
        "/payments/checkout",
        "POST",
        {
          ...requestContext,
          bookingId: reservation.bookingId,
          email: guest.email,
          phone: guest.phone,
          provider: selectedProvider,
          option: paymentOption,
        },
        { "Idempotency-Key": key },
      );
      if (!result.checkoutUrl) {
        setError("Your secure payment link is being prepared. Please try again shortly.");
        return;
      }
      window.sessionStorage.setItem(
        `castouri-payment-${result.paymentId}`,
        JSON.stringify({ email: guest.email, phone: guest.phone, ...requestContext }),
      );
      window.location.assign(result.checkoutUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start secure checkout");
    } finally {
      setBusy(false);
    }
  }

  function setRoomSelection(type: RoomType, update: Partial<Selection>) {
    setSelection((current) => ({
      ...current,
      [type.id]: {
        ratePlanId: current[type.id]?.ratePlanId ?? type.ratePlans[0]?.id ?? "",
        quantity: current[type.id]?.quantity ?? 0,
        ...update,
      },
    }));
    setQuote(null);
  }

  function toggleService(serviceId: string) {
    setServices((current) =>
      current.includes(serviceId)
        ? current.filter((value) => value !== serviceId)
        : [...current, serviceId],
    );
    setQuote(null);
  }

  function updateChildren(count: number) {
    setChildren(count);
    setChildAges((current) => Array.from({ length: count }, (_, index) => current[index] ?? 0));
  }

  return (
    <main className="booking-shell">
      <header className="booking-header">
        <a href="/">Back to the resort</a>
        <span>SECURE RESERVATION</span>
      </header>
      <section className="booking-intro">
        <p className="site-kicker">YOUR STAY, YOUR WAY</p>
        <h1>{availability?.resort.name ?? "Find your stay"}</h1>
        <p>Explore live room availability, transparent rates and thoughtful extras.</p>
      </section>

      {error && (
        <p className="booking-error" role="alert">
          {error}
        </p>
      )}

      {stage === "search" && (
        <form className="booking-search booking-card" onSubmit={(event) => void search(event)}>
          <div className="booking-search-heading">
            <div>
              <p className="site-kicker">PLAN YOUR VISIT</p>
              <h2>Stay details</h2>
            </div>
            <p>Choose your dates and guests to see live room options and rates.</p>
          </div>
          <label>
            Check-in
            <input
              type="date"
              min={localDate()}
              value={checkIn}
              onChange={(event) => setCheckIn(event.target.value)}
              required
            />
          </label>
          <label>
            Check-out
            <input
              type="date"
              min={checkIn || localDate(1)}
              value={checkOut}
              onChange={(event) => setCheckOut(event.target.value)}
              required
            />
          </label>
          <label>
            Adults
            <input
              type="number"
              min="1"
              max="40"
              value={adults}
              onChange={(event) => setAdults(Number(event.target.value))}
              required
            />
          </label>
          <label>
            Children
            <input
              type="number"
              min="0"
              max="40"
              value={children}
              onChange={(event) => updateChildren(Number(event.target.value))}
            />
          </label>
          {children > 0 && (
            <div className="booking-child-ages">
              {Array.from({ length: children }, (_, index) => (
                <label key={index}>
                  Child {index + 1} age
                  <input
                    type="number"
                    min="0"
                    max="17"
                    value={childAges[index] ?? 0}
                    onChange={(event) =>
                      setChildAges((current) =>
                        current.map((age, ageIndex) =>
                          ageIndex === index ? Number(event.target.value) : age,
                        ),
                      )
                    }
                    required={availability?.bookingSettings.childrenRequireAges ?? true}
                  />
                </label>
              ))}
            </div>
          )}
          <button className="booking-primary" disabled={busy}>
            {busy ? (
              "Searching..."
            ) : (
              <>
                Search availability <span aria-hidden="true">→</span>
              </>
            )}
          </button>
        </form>
      )}

      {stage === "rooms" && availability && (
        <section className="booking-results">
          <div className="booking-results-heading">
            <div>
              <p className="site-kicker">
                {availability.stay.checkIn} — {availability.stay.checkOut} ·{" "}
                {availability.stay.nights} {availability.stay.nights === 1 ? "night" : "nights"}
              </p>
              <h2>Choose your room</h2>
            </div>
            <button className="booking-link-button" onClick={() => setStage("search")}>
              Change dates
            </button>
          </div>

          {!availability.roomTypes.length && (
            <div className="booking-card booking-empty">
              <h3>No rooms available for those dates</h3>
              <p>Try different dates or contact the resort for assistance.</p>
              <button className="booking-primary" onClick={() => setStage("search")}>
                Search other dates
              </button>
            </div>
          )}

          {availability.roomTypes.map((type) => {
            const current = selection[type.id] ?? {
              ratePlanId: type.ratePlans[0]?.id ?? "",
              quantity: 0,
            };
            const plan = type.ratePlans.find((candidate) => candidate.id === current.ratePlanId);
            const image = imageUrl(type.imageUrl);
            return (
              <article className="booking-room booking-card" key={type.id}>
                {image ? (
                  <img src={image} alt={type.name} />
                ) : (
                  <div className="booking-room-placeholder" aria-hidden="true" />
                )}
                <div className="booking-room-info">
                  <p className="site-kicker">{type.availableRooms} available</p>
                  <h3>{type.name}</h3>
                  <p>
                    {type.description ||
                      type.bedConfiguration ||
                      "A comfortable room for your stay."}
                  </p>
                  {type.amenities.length > 0 && (
                    <ul className="booking-amenities">
                      {type.amenities.map((amenity) => (
                        <li key={amenity.id}>{amenity.name}</li>
                      ))}
                    </ul>
                  )}
                  <p className="booking-capacity">Up to {type.maxOccupancy} guests per room</p>
                </div>
                <div className="booking-room-rate">
                  <label>
                    Rate plan
                    <select
                      value={current.ratePlanId}
                      onChange={(event) =>
                        setRoomSelection(type, { ratePlanId: event.target.value })
                      }
                    >
                      {type.ratePlans.map((rate) => (
                        <option key={rate.id} value={rate.id}>
                          {rate.name} · {rate.mealPlan.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>
                    {plan ? formatMoney(plan.quote.total, availability.resort.currency) : "—"}{" "}
                    <span>total for selected rooms</span>
                  </p>
                  <label>
                    Rooms
                    <select
                      value={current.quantity}
                      onChange={(event) =>
                        setRoomSelection(type, { quantity: Number(event.target.value) })
                      }
                    >
                      <option value="0">Not selected</option>
                      {Array.from({ length: type.availableRooms }, (_, index) => index + 1).map(
                        (quantity) => (
                          <option key={quantity} value={quantity}>
                            {quantity}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                </div>
              </article>
            );
          })}

          {availability.services.length > 0 && (
            <section className="booking-card booking-extras">
              <h3>Enhance your stay</h3>
              {availability.services.map((service) => (
                <label className="booking-service" key={service.id}>
                  <span>
                    {service.name}
                    <small>{formatMoney(service.price, service.currency)}</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={services.includes(service.id)}
                    onChange={() => toggleService(service.id)}
                    aria-label={`Add ${service.name}`}
                  />
                </label>
              ))}
            </section>
          )}

          <div className="booking-review-bar">
            <label>
              Coupon code
              <input
                value={couponCode}
                onChange={(event) => {
                  setCouponCode(event.target.value);
                  setQuote(null);
                }}
                maxLength={80}
              />
            </label>
            <button
              className="booking-primary"
              disabled={busy || !selectedRooms.length}
              onClick={() => void reviewPrice()}
            >
              {busy ? "Calculating..." : "Review total"}
            </button>
          </div>
        </section>
      )}

      {stage === "review" && quote && (
        <section className="booking-card booking-summary">
          <p className="site-kicker">PRICE SUMMARY</p>
          <h2>Review your stay</h2>
          {quote.lines.map((line, index) => (
            <div className="booking-summary-line" key={`${line.roomTypeName}-${index}`}>
              <span>
                {line.quantity} × {line.roomTypeName} · {line.ratePlanName}
              </span>
              <strong>{formatMoney(line.subtotal, quote.currency)}</strong>
            </div>
          ))}
          {quote.services.map((service) => (
            <div className="booking-summary-line" key={service.name}>
              <span>
                {service.quantity} × {service.name}
              </span>
              <strong>{formatMoney(service.subtotal, quote.currency)}</strong>
            </div>
          ))}
          <div className="booking-summary-line">
            <span>Subtotal</span>
            <strong>{formatMoney(quote.subtotal, quote.currency)}</strong>
          </div>
          {quote.discount > 0 && (
            <div className="booking-summary-line">
              <span>Discount{quote.couponCode ? ` · ${quote.couponCode}` : ""}</span>
              <strong>−{formatMoney(quote.discount, quote.currency)}</strong>
            </div>
          )}
          <div className="booking-summary-line">
            <span>Taxes</span>
            <strong>{formatMoney(quote.tax, quote.currency)}</strong>
          </div>
          <div className="booking-summary-total">
            <span>Total</span>
            <strong>{formatMoney(quote.total, quote.currency)}</strong>
          </div>
          <p className="booking-policy">{quote.cancellationPolicy}</p>
          <div className="booking-actions">
            <button className="booking-link-button" onClick={() => setStage("rooms")}>
              Change selection
            </button>
            <button className="booking-primary" disabled={busy} onClick={() => void placeHold()}>
              {busy ? "Holding rooms..." : "Continue to guest details"}
            </button>
          </div>
        </section>
      )}

      {stage === "guest" && hold && quote && (
        <section className="booking-card booking-guest">
          <div className="booking-hold-timer" role="status">
            Rooms held for {Math.floor(remainingSeconds / 60)}:
            {String(remainingSeconds % 60).padStart(2, "0")}
          </div>
          <h2>Guest details</h2>
          <p>
            {hold.roomCount} room(s) · {formatMoney(quote.total, quote.currency)}
          </p>
          <form onSubmit={(event) => void complete(event)}>
            <div className="booking-guest-grid">
              <label>
                First name
                <input
                  value={guest.firstName}
                  onChange={(event) => setGuest({ ...guest, firstName: event.target.value })}
                  autoComplete="given-name"
                  required
                />
              </label>
              <label>
                Last name
                <input
                  value={guest.lastName}
                  onChange={(event) => setGuest({ ...guest, lastName: event.target.value })}
                  autoComplete="family-name"
                  required
                />
              </label>
              <label>
                Email
                <input
                  type="email"
                  value={guest.email}
                  onChange={(event) => setGuest({ ...guest, email: event.target.value })}
                  autoComplete="email"
                  required
                />
              </label>
              <label>
                Phone
                <input
                  type="tel"
                  value={guest.phone}
                  onChange={(event) => setGuest({ ...guest, phone: event.target.value })}
                  autoComplete="tel"
                />
              </label>
              <label>
                Country
                <input
                  value={guest.country}
                  onChange={(event) => setGuest({ ...guest, country: event.target.value })}
                  autoComplete="country-name"
                />
              </label>
              <label>
                Preferred language
                <input
                  value={guest.preferredLanguage}
                  onChange={(event) =>
                    setGuest({ ...guest, preferredLanguage: event.target.value })
                  }
                  autoComplete="language"
                />
              </label>
            </div>
            <label className="booking-terms">
              <input
                type="checkbox"
                checked={guest.marketingConsent}
                onChange={(event) => setGuest({ ...guest, marketingConsent: event.target.checked })}
              />
              <span>I agree to receive occasional resort news and offers.</span>
            </label>
            <label className="booking-terms">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(event) => setTermsAccepted(event.target.checked)}
                required
              />
              <span>I accept the cancellation policy and booking terms shown above.</span>
            </label>
            <p className="booking-policy">{quote.cancellationPolicy}</p>
            <div className="booking-actions">
              <button
                className="booking-link-button"
                type="button"
                onClick={() => void releaseHold()}
              >
                Change room selection
              </button>
              <button className="booking-primary" disabled={busy || remainingSeconds <= 0}>
                {busy ? "Submitting..." : "Complete reservation request"}
              </button>
            </div>
          </form>
        </section>
      )}

      {stage === "complete" && reservation && (
        <section className="booking-card booking-confirmation" role="status">
          <p className="site-kicker">REQUEST RECEIVED</p>
          <h2>Your reservation request is on its way.</h2>
          <div className="booking-confirmation-reference">
            <span>Reservation reference</span>
            <strong>{reservation.reference}</strong>
          </div>
          <div className="booking-confirmation-details">
            <div>
              <span>Reservation status</span>
              <strong>{reservation.status.replaceAll("_", " ")}</strong>
            </div>
            <div>
              <span>Payment status</span>
              <strong>{reservation.paymentStatus}</strong>
            </div>
          </div>
          <p className="booking-confirmation-message">{reservation.message}</p>
          <div className="booking-confirmation-total">
            <span>
              <strong>{reservation.paymentRequired ? "Amount due" : "Total recorded"}</strong>
              <small>
                {reservation.paymentRequired
                  ? "Payment is not yet confirmed."
                  : "Recorded by the resort."}
              </small>
            </span>
            <strong className="booking-confirmation-amount">
              {formatMoney(reservation.total, reservation.currency)}
            </strong>
          </div>
          {providerLoading && (
            <p className="booking-payment-loading" role="status">
              Loading secure payment options…
            </p>
          )}
          {!providerLoading && paymentProviders.length > 0 && (
            <section className="booking-card booking-payment-options">
              <h3>Pay securely online</h3>
              <p>Payment is confirmed only after the resort receives provider verification.</p>
              <label>
                Payment provider
                <select
                  value={selectedProvider}
                  onChange={(event) => {
                    setSelectedProvider(event.target.value);
                    setPaymentAttemptKey("");
                    setPaymentOption("full");
                  }}
                >
                  {paymentProviders.map((option) => (
                    <option key={option.provider} value={option.provider}>
                      {option.provider} · {option.environment}
                    </option>
                  ))}
                </select>
              </label>
              {paymentProviders.find((item) => item.provider === selectedProvider)
                ?.supportsAdvance && (
                <label>
                  Payment amount
                  <select
                    value={paymentOption}
                    onChange={(event) => {
                      setPaymentOption(event.target.value as "full" | "advance");
                      setPaymentAttemptKey("");
                    }}
                  >
                    <option value="full">Full outstanding balance</option>
                    <option value="advance">Configured advance payment</option>
                  </select>
                </label>
              )}
              <button
                className="booking-primary"
                disabled={busy}
                onClick={() => void startPayment()}
              >
                {busy ? "Preparing checkout…" : "Continue to secure checkout"}
              </button>
            </section>
          )}
          {!providerLoading && paymentProviders.length === 0 && (
            <p className="booking-payment-unavailable">
              Online payment is not configured. The resort will contact you about payment.
            </p>
          )}
          <div className="booking-confirmation-actions">
            <a className="booking-confirmation-portal" href={reservation.guestPortalUrl}>
              Open your secure guest portal
            </a>
            <a className="booking-primary" href="/">
              Return to the resort
            </a>
          </div>
        </section>
      )}
    </main>
  );
}
