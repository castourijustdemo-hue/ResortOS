"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
const translations = {
  en: {
    title: "Your stay",
    accessRequired: "Open the private guest link provided with your reservation.",
    invalidLink: "This guest link is invalid or has expired. Contact the resort for a new link.",
    connectionError:
      "We couldn't connect to the guest portal. Check your connection or contact the resort.",
    loading: "Loading your stay…",
    reservation: "Reservation",
    arrival: "Check-in",
    departure: "Check-out",
    rooms: "Your room",
    balance: "Outstanding balance",
    paymentStatus: "Payment status",
    guestDetails: "Pre-arrival registration",
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phone: "Phone",
    country: "Country",
    language: "Preferred language",
    save: "Save guest details",
    services: "Guest services",
    requestType: "What do you need?",
    early: "Early check-in",
    late: "Late checkout",
    transfer: "Airport transfer",
    housekeeping: "Housekeeping",
    roomService: "Room service",
    amenities: "Additional amenities",
    activity: "Activity reservation",
    reception: "Contact reception",
    complaint: "Report a concern",
    checkoutRequest: "Request checkout",
    preferredTime: "Preferred time",
    flight: "Flight number (optional)",
    arrivalTime: "Arrival time",
    passengers: "Passengers",
    item: "Activity, amenity or item",
    quantity: "Quantity",
    subject: "Subject",
    message: "Message or special instructions",
    sendRequest: "Send request",
    requestHistory: "Your requests",
    status: "Status",
    facilities: "Resort facilities",
    activities: "Activities and experiences",
    noFacilities: "Facility information is not available yet.",
    noActivities: "No activities are published for this resort yet.",
    portalQr: "Your private guest link",
    feedback: "Share your feedback",
    rating: "Rating",
    comment: "Your comments",
    submitFeedback: "Submit feedback",
    feedbackSaved: "Thank you. Your feedback has been received.",
    saved: "Saved.",
    sent: "Your request has been sent to the resort.",
    error: "We couldn't complete that request.",
    signIn: "This private link protects access to your stay. Keep it safe.",
    requested: "requested",
    acknowledged: "acknowledged",
    inProgress: "in progress",
    completed: "completed",
    declined: "declined",
    adults: "Adults",
    children: "Children",
  },
  es: {
    title: "Su estancia",
    accessRequired: "Abra el enlace privado para huéspedes recibido con su reserva.",
    invalidLink: "Este enlace no es válido o ha caducado. Contacte con el resort.",
    connectionError:
      "No se pudo conectar con el portal. Compruebe su conexión o contacte con el resort.",
    loading: "Cargando su estancia…",
    reservation: "Reserva",
    arrival: "Entrada",
    departure: "Salida",
    rooms: "Su habitación",
    balance: "Saldo pendiente",
    paymentStatus: "Estado del pago",
    guestDetails: "Registro previo a la llegada",
    firstName: "Nombre",
    lastName: "Apellidos",
    email: "Correo electrónico",
    phone: "Teléfono",
    country: "País",
    language: "Idioma preferido",
    save: "Guardar datos",
    services: "Servicios para huéspedes",
    requestType: "¿Qué necesita?",
    early: "Entrada anticipada",
    late: "Salida tardía",
    transfer: "Traslado al aeropuerto",
    housekeeping: "Limpieza",
    roomService: "Servicio de habitaciones",
    amenities: "Servicios adicionales",
    activity: "Reservar actividad",
    reception: "Contactar recepción",
    complaint: "Informar de un problema",
    checkoutRequest: "Solicitar salida",
    preferredTime: "Hora preferida",
    flight: "Número de vuelo (opcional)",
    arrivalTime: "Hora de llegada",
    passengers: "Pasajeros",
    item: "Actividad, servicio o artículo",
    quantity: "Cantidad",
    subject: "Asunto",
    message: "Mensaje o instrucciones",
    sendRequest: "Enviar solicitud",
    requestHistory: "Sus solicitudes",
    status: "Estado",
    facilities: "Instalaciones del resort",
    activities: "Actividades y experiencias",
    noFacilities: "La información no está disponible todavía.",
    noActivities: "Todavía no hay actividades publicadas.",
    portalQr: "Su enlace privado para huéspedes",
    feedback: "Comparta su opinión",
    rating: "Valoración",
    comment: "Comentarios",
    submitFeedback: "Enviar opinión",
    feedbackSaved: "Gracias. Hemos recibido su opinión.",
    saved: "Guardado.",
    sent: "Su solicitud se envió al resort.",
    error: "No se pudo completar la solicitud.",
    signIn: "Este enlace privado protege su estancia. Guárdelo con cuidado.",
    requested: "solicitado",
    acknowledged: "confirmado",
    inProgress: "en curso",
    completed: "completado",
    declined: "rechazado",
    adults: "Adultos",
    children: "Niños",
  },
  fr: {
    title: "Votre séjour",
    accessRequired: "Ouvrez le lien privé reçu avec votre réservation.",
    invalidLink: "Ce lien est invalide ou expiré. Contactez le complexe hôtelier.",
    connectionError:
      "Impossible de joindre le portail. Vérifiez votre connexion ou contactez le complexe.",
    loading: "Chargement de votre séjour…",
    reservation: "Réservation",
    arrival: "Arrivée",
    departure: "Départ",
    rooms: "Votre chambre",
    balance: "Solde restant",
    paymentStatus: "État du paiement",
    guestDetails: "Enregistrement avant l’arrivée",
    firstName: "Prénom",
    lastName: "Nom",
    email: "E-mail",
    phone: "Téléphone",
    country: "Pays",
    language: "Langue préférée",
    save: "Enregistrer",
    services: "Services aux clients",
    requestType: "De quoi avez-vous besoin ?",
    early: "Arrivée anticipée",
    late: "Départ tardif",
    transfer: "Transfert aéroport",
    housekeeping: "Ménage",
    roomService: "Service en chambre",
    amenities: "Équipements supplémentaires",
    activity: "Réserver une activité",
    reception: "Contacter la réception",
    complaint: "Signaler un problème",
    checkoutRequest: "Demander le départ",
    preferredTime: "Heure souhaitée",
    flight: "Numéro de vol (facultatif)",
    arrivalTime: "Heure d’arrivée",
    passengers: "Passagers",
    item: "Activité, équipement ou article",
    quantity: "Quantité",
    subject: "Objet",
    message: "Message ou instructions",
    sendRequest: "Envoyer la demande",
    requestHistory: "Vos demandes",
    status: "État",
    facilities: "Installations",
    activities: "Activités et expériences",
    noFacilities: "Informations non disponibles pour le moment.",
    noActivities: "Aucune activité n’est publiée pour le moment.",
    portalQr: "Votre lien privé",
    feedback: "Donnez votre avis",
    rating: "Note",
    comment: "Commentaires",
    submitFeedback: "Envoyer l’avis",
    feedbackSaved: "Merci, votre avis a été reçu.",
    saved: "Enregistré.",
    sent: "Votre demande a été envoyée.",
    error: "La demande n’a pas pu aboutir.",
    signIn: "Ce lien privé protège votre séjour. Conservez-le en lieu sûr.",
    requested: "demandé",
    acknowledged: "confirmé",
    inProgress: "en cours",
    completed: "terminé",
    declined: "refusé",
    adults: "Adultes",
    children: "Enfants",
  },
} as const;

type Locale = keyof typeof translations;
class PortalApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly correlationId?: string,
  ) {
    super(message);
    this.name = "PortalApiError";
  }
}

type PortalPayload = {
  resort: {
    name: string;
    timezone: string;
    currency: string;
    locale: string;
    supportedLocales: string[];
  };
  booking: {
    reference: string;
    status: string;
    paymentStatus: string;
    currency: string;
    total: number;
    balanceDue: number;
    checkIn: string;
    checkOut: string;
    adults: number;
    children: number;
    guest: {
      firstName: string;
      lastName: string;
      email: string | null;
      phone: string | null;
      country: string | null;
      preferredLanguage: string | null;
    };
    guests: Array<{
      firstName: string;
      lastName: string;
      email: string | null;
      phone: string | null;
    }>;
    rooms: Array<{ name: string; quantity: number; checkIn: string; checkOut: string }>;
  };
  requests: Array<{
    id: string;
    requestType: string;
    status: string;
    details: unknown;
    requestedAt: string;
  }>;
  facilities: Array<{ title: string; excerpt: string | null; heroImage: string | null }>;
  activities: Array<{ title: string; excerpt: string | null; heroImage: string | null }>;
  payments: Array<{ status: string; amount: number; currency: string; paidAt: string | null }>;
  feedbackSubmitted: boolean;
  enquiries: Array<{
    id: string;
    subject: string;
    message: string;
    status: string;
    createdAt: string;
  }>;
};

const requestTypes = [
  "early_checkin",
  "late_checkout",
  "airport_transfer",
  "housekeeping",
  "room_service",
  "additional_amenities",
  "activity_reservation",
  "reception",
  "complaint",
  "checkout",
] as const;

export default function GuestStayPage() {
  const initialized = useRef(false);
  const [accessToken, setAccessToken] = useState("");
  const [portalUrl, setPortalUrl] = useState("");
  const [payload, setPayload] = useState<PortalPayload | null>(null);
  const [locale, setLocale] = useState<Locale>("en");
  const [type, setType] = useState<(typeof requestTypes)[number]>("early_checkin");
  const [rating, setRating] = useState(5);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [supportReference, setSupportReference] = useState("");
  const [responseStatus, setResponseStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const t = translations[locale];

  const request = useCallback(
    async <T,>(path: string, method = "GET", data?: unknown, idempotent = false): Promise<T> => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        "Accept-Language": locale,
      };
      if (data !== undefined) headers["Content-Type"] = "application/json";
      if (idempotent) headers["Idempotency-Key"] = crypto.randomUUID();
      const response = await fetch(`${API}${path}`, {
        method,
        headers,
        cache: "no-store",
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message =
          result && typeof result.message === "string"
            ? result.message
            : `Request failed (${response.status})`;
        throw new PortalApiError(
          message,
          response.status,
          result && typeof result.correlationId === "string" ? result.correlationId : undefined,
        );
      }
      return result as T;
    },
    [accessToken, locale],
  );

  const reload = useCallback(async () => {
    if (!accessToken) return;
    setError("");
    setSupportReference("");
    setResponseStatus(null);
    try {
      const result = await request<PortalPayload>("/guest-portal/stay");
      setPayload(result);
      const preferred =
        result.booking.guest.preferredLanguage?.split("-")[0] ?? result.resort.locale;
      if (preferred in translations) setLocale(preferred as Locale);
    } catch (reason) {
      setPayload(null);
      setError(reason instanceof TypeError ? t.connectionError : t.invalidLink);
      setSupportReference(reason instanceof PortalApiError ? (reason.correlationId ?? "") : "");
      setResponseStatus(reason instanceof PortalApiError ? reason.status : null);
    } finally {
      setLoading(false);
    }
  }, [accessToken, request, t.invalidLink]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    const url = new URL(window.location.href);
    const token = url.searchParams.get("access") ?? "";
    setPortalUrl(window.location.href);
    window.history.replaceState(null, "", window.location.pathname);
    setAccessToken(token);
    if (!token) setLoading(false);
  }, []);

  useEffect(() => {
    if (accessToken) void reload();
  }, [accessToken, reload]);

  const currency = payload?.booking.currency ?? "USD";
  const formatMoney = useMemo(
    () => (value: number) =>
      new Intl.NumberFormat(locale, { style: "currency", currency }).format(value),
    [currency, locale],
  );

  async function submit(
    event: FormEvent<HTMLFormElement>,
    path: string,
    data: unknown,
    success: string,
    idempotent = false,
  ) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await request(
        path,
        path === "/guest-portal/registration" ? "PATCH" : "POST",
        data,
        idempotent,
      );
      setNotice(success);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t.error);
    } finally {
      setBusy(false);
    }
  }

  const requestLabel: Record<(typeof requestTypes)[number], string> = {
    early_checkin: t.early,
    late_checkout: t.late,
    airport_transfer: t.transfer,
    housekeeping: t.housekeeping,
    room_service: t.roomService,
    additional_amenities: t.amenities,
    activity_reservation: t.activity,
    reception: t.reception,
    complaint: t.complaint,
    checkout: t.checkoutRequest,
  };

  if (loading) {
    return (
      <main className="shell stay-shell">
        <p role="status">{t.loading}</p>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className="shell login-shell">
        <a className="brand" href="/">
          Castouri <span>Guest Portal</span>
        </a>
        <section className="login-card">
          <label>
            Language
            <select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              <option value="en">English</option>
              <option value="es">Español</option>
              <option value="fr">Français</option>
            </select>
          </label>
          <h1>{t.title}</h1>
          <p role={error ? "alert" : undefined}>{error || t.accessRequired}</p>
          {(responseStatus !== null || supportReference) && (
            <small className="portal-support-reference">
              {responseStatus !== null && `API response: HTTP ${responseStatus}`}
              {responseStatus !== null && supportReference && " · "}
              {supportReference && `Support reference: ${supportReference}`}
            </small>
          )}
        </section>
      </main>
    );
  }

  const booking = payload.booking;
  return (
    <main className="shell stay-shell">
      <header className="topbar">
        <a className="brand" href="/">
          {payload.resort.name} <span>Guest Portal</span>
        </a>
        <label className="language-picker">
          <span className="sr-only">{t.language}</span>
          <select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
            <option value="en">English</option>
            <option value="es">Español</option>
            <option value="fr">Français</option>
          </select>
        </label>
      </header>

      <section className="welcome">
        <p className="eyebrow">{t.title.toUpperCase()}</p>
        <h1>
          {booking.guest.firstName}, {t.title.toLowerCase()}
        </h1>
        <p>{t.signIn}</p>
      </section>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="stay-grid">
        <article className="card">
          <p className="eyebrow">{t.reservation}</p>
          <h2>{booking.reference}</h2>
          <p className="stay-status">
            {booking.status.replaceAll("_", " ")} · {t.paymentStatus}: {booking.paymentStatus}
          </p>
          <div className="stay-facts">
            <span>
              {t.arrival}
              <strong>{new Date(booking.checkIn).toLocaleDateString(locale)}</strong>
            </span>
            <span>
              {t.departure}
              <strong>{new Date(booking.checkOut).toLocaleDateString(locale)}</strong>
            </span>
            <span>
              {t.adults}
              <strong>{booking.adults}</strong>
            </span>
            <span>
              {t.children}
              <strong>{booking.children}</strong>
            </span>
          </div>
          <h3>{t.rooms}</h3>
          {booking.rooms.map((room, index) => (
            <p key={`${room.name}-${index}`}>
              {room.quantity} × {room.name}
            </p>
          ))}
          <div className="balance-panel">
            <span>{t.balance}</span>
            <strong>{formatMoney(booking.balanceDue)}</strong>
          </div>
          {payload.payments.map((payment, index) => (
            <p className="payment-line" key={`${payment.status}-${index}`}>
              {payment.status} · {formatMoney(payment.amount)}
            </p>
          ))}
        </article>

        <article className="card">
          <h2>{t.guestDetails}</h2>
          <form
            onSubmit={(event) =>
              void submit(
                event,
                "/guest-portal/registration",
                {
                  firstName: new FormData(event.currentTarget).get("firstName"),
                  lastName: new FormData(event.currentTarget).get("lastName"),
                  email: new FormData(event.currentTarget).get("email"),
                  phone: new FormData(event.currentTarget).get("phone"),
                  country: new FormData(event.currentTarget).get("country"),
                  preferredLanguage: locale,
                },
                t.saved,
              )
            }
          >
            <label>
              {t.firstName}
              <input
                name="firstName"
                defaultValue={booking.guest.firstName}
                required
                maxLength={100}
              />
            </label>
            <label>
              {t.lastName}
              <input
                name="lastName"
                defaultValue={booking.guest.lastName}
                required
                maxLength={100}
              />
            </label>
            <label>
              {t.email}
              <input
                name="email"
                type="email"
                defaultValue={booking.guest.email ?? ""}
                maxLength={254}
              />
            </label>
            <label>
              {t.phone}
              <input
                name="phone"
                type="tel"
                defaultValue={booking.guest.phone ?? ""}
                maxLength={40}
              />
            </label>
            <label>
              {t.country}
              <input name="country" defaultValue={booking.guest.country ?? ""} maxLength={100} />
            </label>
            <button className="button" disabled={busy}>
              {t.save}
            </button>
          </form>
        </article>
      </section>

      <section className="card spaced">
        <h2>{t.services}</h2>
        <form
          onSubmit={(event) => {
            const form = new FormData(event.currentTarget);
            const currentType = String(form.get("type")) as (typeof requestTypes)[number];
            const data: Record<string, unknown> = { type: currentType };
            for (const key of [
              "time",
              "flightNumber",
              "arrivalTime",
              "passengers",
              "item",
              "quantity",
              "subject",
              "message",
            ]) {
              const value = form.get(key);
              if (typeof value === "string" && value.trim()) data[key] = value.trim();
            }
            void submit(event, "/guest-portal/requests", data, t.sent, true);
          }}
        >
          <label>
            {t.requestType}
            <select
              name="type"
              value={type}
              onChange={(event) => setType(event.target.value as typeof type)}
            >
              {requestTypes.map((option) => (
                <option key={option} value={option}>
                  {requestLabel[option]}
                </option>
              ))}
            </select>
          </label>
          {(type === "early_checkin" || type === "late_checkout") && (
            <label>
              {t.preferredTime}
              <input name="time" type="time" />
            </label>
          )}
          {type === "airport_transfer" && (
            <>
              <label>
                {t.flight}
                <input name="flightNumber" maxLength={40} />
              </label>
              <label>
                {t.arrivalTime}
                <input name="arrivalTime" type="datetime-local" required />
              </label>
              <label>
                {t.passengers}
                <input name="passengers" type="number" min="1" max="40" defaultValue="1" required />
              </label>
            </>
          )}
          {[
            "housekeeping",
            "room_service",
            "additional_amenities",
            "activity_reservation",
          ].includes(type) && (
            <>
              <label>
                {t.item}
                {type === "activity_reservation" && payload.activities.length > 0 ? (
                  <select name="item" required>
                    {payload.activities.map((activity) => (
                      <option key={activity.title} value={activity.title}>
                        {activity.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input name="item" required maxLength={120} />
                )}
              </label>
              <label>
                {t.quantity}
                <input name="quantity" type="number" min="1" max="20" defaultValue="1" />
              </label>
            </>
          )}
          {(type === "reception" || type === "complaint") && (
            <label>
              {t.subject}
              <input name="subject" required maxLength={160} />
            </label>
          )}
          <label>
            {t.message}
            <textarea
              name="message"
              rows={3}
              maxLength={2000}
              required={type === "reception" || type === "complaint" || type === "checkout"}
            />
          </label>
          <button className="button" disabled={busy}>
            {t.sendRequest}
          </button>
        </form>
      </section>

      <section className="grid spaced">
        <article className="card">
          <h2>{t.requestHistory}</h2>
          {payload.requests.length === 0 && payload.enquiries.length === 0 ? (
            <p>—</p>
          ) : (
            <>
              {payload.requests.map((request) => (
                <div className="request-row" key={request.id}>
                  <strong>
                    {requestLabel[request.requestType as keyof typeof requestLabel] ??
                      request.requestType.replaceAll("_", " ")}
                  </strong>
                  <span>
                    {t.status}: {request.status.replaceAll("_", " ")}
                  </span>
                  <small>{new Date(request.requestedAt).toLocaleString(locale)}</small>
                </div>
              ))}
              {payload.enquiries.map((enquiry) => (
                <div className="request-row" key={enquiry.id}>
                  <strong>{enquiry.subject}</strong>
                  <span>
                    {t.status}: {enquiry.status.replaceAll("_", " ")}
                  </span>
                  <small>{new Date(enquiry.createdAt).toLocaleString(locale)}</small>
                </div>
              ))}
            </>
          )}
        </article>
        <article className="card qr-card">
          <h2>{t.portalQr}</h2>
          <QRCodeSVG value={portalUrl} size={176} level="M" includeMargin />
          <p>{t.signIn}</p>
        </article>
      </section>

      <section className="grid spaced">
        <article className="card">
          <h2>{t.facilities}</h2>
          {payload.facilities.length === 0 ? (
            <p>{t.noFacilities}</p>
          ) : (
            payload.facilities.map((facility) => (
              <div className="content-row" key={facility.title}>
                <h3>{facility.title}</h3>
                <p>{facility.excerpt}</p>
              </div>
            ))
          )}
        </article>
        <article className="card">
          <h2>{t.activities}</h2>
          {payload.activities.length === 0 ? (
            <p>{t.noActivities}</p>
          ) : (
            payload.activities.map((activity) => (
              <div className="content-row" key={activity.title}>
                <h3>{activity.title}</h3>
                <p>{activity.excerpt}</p>
              </div>
            ))
          )}
        </article>
      </section>

      {!payload.feedbackSubmitted && (
        <section className="card spaced">
          <h2>{t.feedback}</h2>
          <form
            onSubmit={(event) => {
              const form = new FormData(event.currentTarget);
              void submit(
                event,
                "/guest-portal/feedback",
                {
                  rating,
                  comment: form.get("comment"),
                },
                t.feedbackSaved,
              );
            }}
          >
            <label>
              {t.rating}
              <select value={rating} onChange={(event) => setRating(Number(event.target.value))}>
                {[5, 4, 3, 2, 1].map((value) => (
                  <option key={value} value={value}>
                    {value} / 5
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t.comment}
              <textarea name="comment" rows={4} maxLength={2000} />
            </label>
            <button className="button" disabled={busy}>
              {t.submitFeedback}
            </button>
          </form>
        </section>
      )}
    </main>
  );
}
