"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import OtaChannelManager from "./ota-channel-manager";
import OperationsWorkboard from "./operations-workboard";
import AutomationBuilder from "./automation-builder";
import AiConciergeAdmin from "./ai-concierge-admin";
import ReportsDashboard from "./reports-dashboard";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
const OPS = "/resort-operations";

type Profile = {
  email: string;
  displayName: string | null;
  roles: string[];
  permissions: string[];
};
type Booking = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  source: string;
  currency: string;
  total: number | string;
  checkIn: string;
  checkOut: string;
  createdAt: string;
  guest: { firstName: string; lastName: string; email: string | null; phone?: string | null };
  items: Array<{
    quantity: number;
    roomType: { name: string };
    room: { roomNumber: string } | null;
  }>;
  payments?: Payment[];
  bookingGuests?: Array<{ firstName: string; lastName: string; email: string | null }>;
};
type DashboardData = {
  resort: { name: string; timezone: string; currency: string };
  asOf: string;
  metrics: {
    totalReservations: number;
    arrivalsToday: number;
    departuresToday: number;
    occupancy: number;
    monthlyRevenue: number | null;
    outstandingPayments: number | null;
    averageDailyRate: number | null;
    revenuePerAvailableRoom: number | null;
  };
  bookingSources: Array<{ source: string; count: number }>;
  recentBookings: Booking[];
  upcomingArrivals: Booking[];
  upcomingDepartures: Booking[];
};
type RoomType = {
  id: string;
  name: string;
  code: string;
  description: string | null;
  imageUrl: string | null;
  baseOccupancy: number;
  maxOccupancy: number;
  rooms: Array<{
    id: string;
    roomNumber: string;
    floor: string | null;
    status: string;
    housekeepingStatus: string;
    occupancyStatus: string;
  }>;
  amenities: Array<{ id: string; name: string; code: string }>;
};
type InventoryRow = {
  id: string;
  roomTypeId: string;
  date: string;
  totalCount: number;
  availableCount: number;
  soldCount: number;
};
type RatePlan = {
  id: string;
  roomTypeId: string;
  name: string;
  code: string;
  currency: string;
  baseAmount: number | string;
  weekdayAmount: number | string | null;
  weekendAmount: number | string | null;
  extraAdultAmount: number | string;
  childAmount: number | string;
  extraBedAmount: number | string;
  mealPlan: string;
  cancellationPolicy: string | null;
  status: string;
  roomType: { name: string };
  seasonalRates: Array<{
    id: string;
    startDate: string;
    endDate: string;
    amount: number | string;
    status: string;
  }>;
};
type ManualBookingOptions = {
  resort: { slug: string; currency: string };
  roomTypes: Array<{
    id: string;
    name: string;
    maxOccupancy: number;
    ratePlans: Array<{ id: string; name: string; currency: string; baseAmount: number | string }>;
  }>;
};
type BookingSettings = {
  taxRate: number | string;
  taxInclusive: boolean;
  holdMinutes: number;
  childrenRequireAges: boolean;
  weekendDays: number[];
  cancellationPolicy: string;
};
type Guest = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  country: string | null;
  preferredLanguage: string | null;
  guestType: string;
  isVip: boolean;
  status: string;
  bookingCount: number;
  completedBookingCount: number;
  totalSpending: number | null;
  preference: {
    marketingConsent: boolean;
    preferredChannel?: string;
    communicationNotes?: string | null;
    preferences?: unknown;
  } | null;
};
type GuestProfile = Guest & {
  notes: Array<{
    id: string;
    note: string;
    createdAt: string;
    author: { displayName: string | null } | null;
  }>;
  bookings: Array<{
    id: string;
    reference: string;
    status: string;
    paymentStatus: string;
    source: string;
    total: number | string | null;
    currency: string;
    checkIn: string;
    checkOut: string;
    items: Array<{ roomType: { name: string }; quantity: number }>;
    payments: Payment[];
    reviews: Array<{ id: string; rating: number; comment: string | null; status: string }>;
  }>;
  enquiries: Array<{
    id: string;
    source: string;
    status: string;
    subject: string;
    message: string;
    createdAt: string;
  }>;
  notifications: Array<{
    id: string;
    channel: string;
    type: string;
    status: string;
    subject: string | null;
    body: string;
    createdAt: string;
  }>;
  consents: Array<{
    id: string;
    purpose: string;
    granted: boolean;
    source: string;
    createdAt: string;
  }>;
  occasions: Array<{
    id: string;
    occasionType: string;
    occasionDate: string;
    isAnnual: boolean;
    notes: string | null;
  }>;
  privacyRequests: Array<{ id: string; requestType: string; status: string; requestedAt: string }>;
  otaReservations: Array<{
    id: string;
    externalReservationId: string;
    status: string;
    currency: string;
    total: number | string;
    receivedAt: string;
  }>;
};
type GuestEnquiry = {
  id: string;
  source: string;
  status: string;
  subject: string;
  message: string;
  contactEmail: string | null;
  contactPhone: string | null;
  createdAt: string;
  guest: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  } | null;
};
type GuestServiceRequest = {
  id: string;
  requestType: string;
  status: string;
  details: Record<string, unknown>;
  requestedAt: string;
  updatedAt: string;
  guest: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  } | null;
  booking: { id: string; reference: string; checkIn: string; checkOut: string } | null;
  service: { name: string } | null;
};
type GuestPrivacyRequest = {
  id: string;
  requestType: string;
  status: string;
  requestedAt: string;
  resolutionNotes: string | null;
  guest: { id: string; firstName: string; lastName: string; email: string | null } | null;
};
type GuestDuplicateGroup = {
  kind: string;
  value: string;
  guests: Array<{
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  }>;
};
type GuestCRMSettings = {
  country: string | null;
  inactiveDays: number;
  highValueSpendThreshold: number | string | null;
  profileRetentionDays: number | null;
  enquiryRetentionDays: number | null;
  communicationRetentionDays: number | null;
};
type Payment = {
  id: string;
  status: string;
  provider: string;
  currency: string;
  amount: number | string;
  createdAt: string;
  checkoutUrl?: string | null;
  gatewayConfigId?: string | null;
  providerReference?: string;
  paymentMethod?: string | null;
  booking: { id: string; reference: string; guest: { firstName: string; lastName: string } };
  refunds?: Array<{ amount: number | string; status: string }>;
};
type Refund = {
  id: string;
  status: string;
  amount: number | string;
  currency: string;
  reason: string | null;
  createdAt: string;
  booking: { reference: string; guest: { firstName: string; lastName: string } };
};
type PaymentBooking = {
  id: string;
  reference: string;
  total: number | string;
  currency: string;
  guest: { firstName: string; lastName: string };
};
type GatewayConfig = {
  id: string;
  provider: string;
  environment: string;
  enabled: boolean;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  advanceAmount: number | null;
  webhookPath: string;
  updatedAt: string;
};
type Reconciliation = {
  from: string;
  to: string;
  paymentCount: number;
  settledAmount: number;
  refundedAmount: number;
  unmatchedWebhookEvents: number;
  providers: Array<{
    provider: string;
    currency: string;
    status: string;
    count: number;
    amount: number;
  }>;
};
type Coupon = {
  id: string;
  code: string;
  type: string;
  value: number | string;
  status: string;
  usedCount: number;
  maxUses: number | null;
  startAt: string | null;
  endAt: string | null;
};
type Staff = {
  userId: string;
  status: string;
  user: { email: string; displayName: string | null };
};
type ResortConfig = { id: string; name: string; slug: string; timezone: string; currency: string };
type CommunicationChannel = "email" | "sms" | "whatsapp";
type CommunicationConfig = {
  id: string;
  channel: CommunicationChannel;
  provider: string;
  senderId: string | null;
  senderName: string | null;
  senderAddress: string | null;
  enabled: boolean;
  hasCredentials: boolean;
};
type CommunicationTemplate = {
  id: string;
  channel: CommunicationChannel;
  code: string;
  category: "transactional" | "operational" | "marketing";
  locale: string;
  subject: string | null;
  body: string;
  providerTemplateName: string | null;
  approvalStatus: string;
  active: boolean;
};
type CommunicationMessage = {
  id: string;
  channel: CommunicationChannel;
  type: string;
  category: string | null;
  recipient: string | null;
  status: string;
  lastError: string | null;
  createdAt: string;
  guest: { firstName: string; lastName: string; email: string | null; phone: string | null } | null;
};
type CommunicationConsent = {
  guestId: string;
  channel: CommunicationChannel;
  granted: boolean;
  source: string;
  createdAt: string;
  guest: { firstName: string; lastName: string; email: string | null; phone: string | null };
};
type Section =
  | "overview"
  | "reservations"
  | "guest-requests"
  | "operations"
  | "automation"
  | "inventory"
  | "rooms"
  | "pricing"
  | "guests"
  | "communications"
  | "ai-concierge"
  | "channels"
  | "finance"
  | "offers"
  | "staff"
  | "reports"
  | "configuration";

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

async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const headers: Record<string, string> = { ...extraHeaders };
  const isFormData = typeof FormData !== "undefined" && data instanceof FormData;
  if (data !== undefined && !isFormData) headers["Content-Type"] = "application/json";
  if (!["GET", "HEAD"].includes(method)) headers["x-csrf-token"] = csrfToken();
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers,
    ...(data === undefined ? {} : { body: isFormData ? data : JSON.stringify(data) }),
  });
  rememberCsrfToken(response);
  if (!response.ok) {
    const body: { message?: string; correlationId?: string } = await response
      .json()
      .catch(() => ({}));
    const correlationId =
      typeof body.correlationId === "string" &&
      body.correlationId !== "missing" &&
      body.correlationId.trim()
        ? body.correlationId
        : "";
    const reference =
      response.status >= 500 && correlationId ? ` (Reference: ${correlationId})` : "";
    throw new Error(`${body.message ?? `Request failed (${response.status})`}${reference}`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

function money(value: number | string | null | undefined, currency: string): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(value));
}

function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function printPaymentReceipt(payment: Payment) {
  const popup = window.open("", "_blank");
  if (!popup) throw new Error("Allow pop-ups to print the payment receipt.");
  const guest = `${payment.booking.guest.firstName} ${payment.booking.guest.lastName}`;
  popup.document.write(`<!doctype html><html><head><title>Payment receipt</title>
    <style>body{font:16px Arial,sans-serif;max-width:640px;margin:48px auto;color:#222}
    h1{font-size:24px}dl{display:grid;grid-template-columns:150px 1fr;gap:12px}
    dt{color:#666}dd{margin:0;font-weight:600}</style></head><body>
    <h1>Payment receipt</h1><p>Castouri ResortOS reservation payment record</p><dl>
    <dt>Reservation</dt><dd>${escapeHtml(payment.booking.reference)}</dd>
    <dt>Guest</dt><dd>${escapeHtml(guest)}</dd>
    <dt>Payment status</dt><dd>${escapeHtml(payment.status)}</dd>
    <dt>Method</dt><dd>${escapeHtml(payment.paymentMethod ?? payment.provider)}</dd>
    <dt>Amount</dt><dd>${escapeHtml(money(payment.amount, payment.currency))}</dd>
    <dt>Recorded</dt><dd>${escapeHtml(new Date(payment.createdAt).toLocaleString())}</dd>
    </dl><script>window.onload=()=>window.print()</script></body></html>`);
  popup.document.close();
}

function dateLabel(value: string): string {
  const day = value.slice(0, 10);
  const safeDate = new Date(`${day}T12:00:00`);
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(safeDate);
}

function todayString(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateInTimezone(timezone: string, offset = 0): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const date = new Date(`${values.year}-${values.month}-${values.day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function exportCsv(bookings: Booking[]) {
  const cells = [
    [
      "Reference",
      "Guest",
      "Email",
      "Check-in",
      "Check-out",
      "Status",
      "Payment",
      "Source",
      "Total",
    ],
    ...bookings.map((booking) => [
      booking.reference,
      `${booking.guest.firstName} ${booking.guest.lastName}`,
      booking.guest.email ?? "",
      booking.checkIn.slice(0, 10),
      booking.checkOut.slice(0, 10),
      booking.status,
      booking.paymentStatus,
      booking.source,
      String(booking.total),
    ]),
  ];
  const csv = cells
    .map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "resort-reservations.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

const sectionInfo: Record<Section, { label: string; icon: string; permission: string }> = {
  overview: { label: "Overview", icon: "◫", permission: "resort.read" },
  reservations: { label: "Reservations", icon: "▤", permission: "bookings.read" },
  "guest-requests": { label: "Guest requests", icon: "✦", permission: "bookings.read" },
  operations: { label: "Housekeeping & maintenance", icon: "⚒", permission: "housekeeping.read" },
  automation: { label: "Workflow automation", icon: "⤳", permission: "automation.read" },
  inventory: { label: "Inventory calendar", icon: "▦", permission: "inventory.read" },
  rooms: { label: "Rooms & categories", icon: "⌂", permission: "rooms.read" },
  pricing: { label: "Rates & pricing", icon: "◇", permission: "rates.read" },
  guests: { label: "Guests", icon: "◎", permission: "guests.read" },
  communications: { label: "Communications", icon: "✉", permission: "communications.read" },
  "ai-concierge": { label: "AI concierge", icon: "✦", permission: "ai.read" },
  channels: { label: "OTA channels", icon: "⇄", permission: "ota.read" },
  finance: { label: "Payments & refunds", icon: "＄", permission: "payments.read" },
  offers: { label: "Offers & coupons", icon: "✳", permission: "coupons.manage" },
  staff: { label: "Team", icon: "♧", permission: "staff.read" },
  reports: { label: "Reports", icon: "▥", permission: "reports.read" },
  configuration: { label: "Property settings", icon: "⚙", permission: "resort.read" },
};

const navigationGroups: Array<{ label: string; sections: Section[] }> = [
  { label: "Front desk", sections: ["overview", "reservations", "guest-requests"] },
  { label: "Property operations", sections: ["operations", "rooms", "inventory", "pricing"] },
  { label: "Guest experience", sections: ["guests", "communications", "ai-concierge"] },
  {
    label: "Business",
    sections: ["channels", "finance", "offers", "automation", "reports", "staff"],
  },
  { label: "Settings", sections: ["configuration"] },
];

export default function OperationsDashboard({
  profile,
  onWebsite,
  onPackageManagement,
  onAccount,
  onSignOut,
}: {
  profile: Profile;
  onWebsite: () => void;
  onPackageManagement: () => void;
  onAccount: () => void;
  onSignOut: () => void;
}) {
  const permissions = new Set(profile.permissions);
  const sections = (Object.keys(sectionInfo) as Section[]).filter((section) =>
    section === "operations"
      ? permissions.has("housekeeping.read") || permissions.has("maintenance.read")
      : permissions.has(sectionInfo[section].permission),
  );
  const [active, setActive] = useState<Section>("overview");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [reportsRefreshToken, setReportsRefreshToken] = useState(0);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [guestRequests, setGuestRequests] = useState<GuestServiceRequest[]>([]);
  const [guestPortalLink, setGuestPortalLink] = useState<{
    bookingId: string;
    url: string;
    expiresAt: string;
  } | null>(null);
  const [manualOptions, setManualOptions] = useState<ManualBookingOptions | null>(null);
  const [showManualBooking, setShowManualBooking] = useState(false);
  const [bookingFilter, setBookingFilter] = useState("");
  const [bookingStatus, setBookingStatus] = useState("");
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [editingRoomType, setEditingRoomType] = useState("");
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [inventoryStart, setInventoryStart] = useState(todayString());
  const [ratePlans, setRatePlans] = useState<RatePlan[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [guestSearch, setGuestSearch] = useState("");
  const [guestSegment, setGuestSegment] = useState("all");
  const [guestCountryFilter, setGuestCountryFilter] = useState("");
  const [guestMarketingFilter, setGuestMarketingFilter] = useState("");
  const [communicationConfigs, setCommunicationConfigs] = useState<CommunicationConfig[]>([]);
  const [communicationTemplates, setCommunicationTemplates] = useState<CommunicationTemplate[]>([]);
  const [communicationMessages, setCommunicationMessages] = useState<CommunicationMessage[]>([]);
  const [communicationConsents, setCommunicationConsents] = useState<CommunicationConsent[]>([]);
  const [communicationGuests, setCommunicationGuests] = useState<Guest[]>([]);
  const [editingCommunicationTemplate, setEditingCommunicationTemplate] = useState("");
  const [crmView, setCrmView] = useState<"guests" | "enquiries" | "privacy" | "settings">("guests");
  const [selectedGuest, setSelectedGuest] = useState<Guest | null>(null);
  const [guestProfile, setGuestProfile] = useState<GuestProfile | null>(null);
  const [guestEnquiries, setGuestEnquiries] = useState<GuestEnquiry[]>([]);
  const [guestDuplicates, setGuestDuplicates] = useState<GuestDuplicateGroup[]>([]);
  const [guestPrivacyRequests, setGuestPrivacyRequests] = useState<GuestPrivacyRequest[]>([]);
  const [guestCRMSettings, setGuestCRMSettings] = useState<GuestCRMSettings | null>(null);
  const [showNewGuest, setShowNewGuest] = useState(false);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [paymentBookings, setPaymentBookings] = useState<PaymentBooking[]>([]);
  const [gatewayConfigs, setGatewayConfigs] = useState<GatewayConfig[]>([]);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [gatewayProvider, setGatewayProvider] = useState("stripe");
  const [gatewayEnvironment, setGatewayEnvironment] = useState("sandbox");
  const [gatewayEnabled, setGatewayEnabled] = useState(false);
  const [gatewayAdvanceAmount, setGatewayAdvanceAmount] = useState("");
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [config, setConfig] = useState<ResortConfig | null>(null);
  const [bookingSettings, setBookingSettings] = useState<BookingSettings | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showNewRoomType, setShowNewRoomType] = useState(false);

  const can = (permission: string) => permissions.has(permission);
  const currentTitle =
    active === "overview"
      ? (dashboard?.resort.name ?? "Resort overview")
      : sectionInfo[active].label;
  const currency = dashboard?.resort.currency ?? config?.currency ?? "USD";

  useEffect(() => {
    const saved = gatewayConfigs.find((gateway) => gateway.provider === gatewayProvider);
    setGatewayEnvironment(saved?.environment ?? "sandbox");
    setGatewayEnabled(saved?.enabled ?? false);
    setGatewayAdvanceAmount(
      saved?.advanceAmount === null || saved?.advanceAmount === undefined
        ? ""
        : String(saved.advanceAmount),
    );
  }, [gatewayConfigs, gatewayProvider]);

  const reload = useCallback(async () => {
    setError("");
    try {
      if (active === "overview") setDashboard(await api<DashboardData>(`${OPS}/dashboard`));
      if (active === "reservations") {
        const [loadedBookings, options] = await Promise.all([
          api<Booking[]>(
            `${OPS}/bookings?${new URLSearchParams({
              ...(bookingFilter ? { q: bookingFilter } : {}),
              ...(bookingStatus ? { status: bookingStatus } : {}),
            })}`,
          ),
          profile.permissions.includes("bookings.manage")
            ? api<ManualBookingOptions>(`${OPS}/booking-options`)
            : Promise.resolve(null),
        ]);
        setBookings(loadedBookings);
        setManualOptions(options);
      }
      if (active === "guest-requests") {
        setGuestRequests(await api<GuestServiceRequest[]>(`${OPS}/guest-requests`));
      }
      if (active === "rooms" || active === "inventory") {
        const types = await api<RoomType[]>(`${OPS}/rooms`);
        setRoomTypes(types);
        if (active === "inventory") {
          const end = todayStringFromISO(inventoryStart, 13);
          const params = new URLSearchParams({ from: inventoryStart, to: end });
          setInventory(await api<InventoryRow[]>(`${OPS}/inventory?${params}`));
        }
      }
      if (active === "pricing") setRatePlans(await api<RatePlan[]>(`${OPS}/rate-plans`));
      if (active === "guests" && crmView === "guests") {
        const params = new URLSearchParams({
          ...(guestSearch ? { q: guestSearch } : {}),
          ...(guestSegment !== "all" ? { segment: guestSegment } : {}),
          ...(guestCountryFilter ? { country: guestCountryFilter } : {}),
          ...(guestMarketingFilter ? { marketingConsent: guestMarketingFilter } : {}),
        });
        const [loadedGuests, duplicates] = await Promise.all([
          api<Guest[]>(`${OPS}/crm/guests?${params}`),
          profile.permissions.includes("guests.merge")
            ? api<GuestDuplicateGroup[]>(`${OPS}/crm/guests/duplicates`)
            : Promise.resolve([]),
        ]);
        setGuests(loadedGuests);
        setGuestDuplicates(duplicates);
      }
      if (active === "guests" && crmView === "enquiries") {
        setGuestEnquiries(await api<GuestEnquiry[]>(`${OPS}/crm/enquiries`));
      }
      if (active === "guests" && crmView === "privacy") {
        const [requests, profiles] = await Promise.all([
          api<GuestPrivacyRequest[]>(`${OPS}/crm/privacy-requests`),
          api<Guest[]>(`${OPS}/crm/guests?limit=500`),
        ]);
        setGuestPrivacyRequests(requests);
        setGuests(profiles);
      }
      if (active === "guests" && crmView === "settings") {
        setGuestCRMSettings(await api<GuestCRMSettings>(`${OPS}/crm/settings`));
      }
      if (active === "finance") {
        const [loadedPayments, loadedRefunds, loadedConfigs, loadedReconciliation, loadedBookings] =
          await Promise.all([
            api<Payment[]>(`${OPS}/payments`),
            api<Refund[]>(`${OPS}/refunds`),
            api<GatewayConfig[]>(`${OPS}/payment-gateways`),
            api<Reconciliation>(`${OPS}/payments/reconciliation`),
            profile.permissions.includes("payments.record")
              ? api<PaymentBooking[]>(`${OPS}/payment-bookings`)
              : Promise.resolve([]),
          ]);
        setPayments(loadedPayments);
        setRefunds(loadedRefunds);
        setGatewayConfigs(loadedConfigs);
        setReconciliation(loadedReconciliation);
        setPaymentBookings(loadedBookings);
      }
      if (active === "offers") setCoupons(await api<Coupon[]>(`${OPS}/coupons`));
      if (active === "staff") setStaff(await api<Staff[]>("/auth/staff"));
      if (active === "configuration") {
        const [savedConfig, savedBookingSettings] = await Promise.all([
          api<ResortConfig>(`${OPS}/configuration`),
          api<BookingSettings>(`${OPS}/booking-settings`),
        ]);
        setConfig(savedConfig);
        setBookingSettings(savedBookingSettings);
      }
      if (active === "communications") {
        const [configs, templates, messages, consents, profiles] = await Promise.all([
          api<CommunicationConfig[]>("/communications/config"),
          api<CommunicationTemplate[]>("/communications/templates"),
          api<CommunicationMessage[]>("/communications/messages"),
          api<CommunicationConsent[]>("/communications/consents"),
          profile.permissions.includes("guests.read")
            ? api<Guest[]>(`${OPS}/crm/guests?limit=500`)
            : Promise.resolve([]),
        ]);
        setCommunicationConfigs(configs);
        setCommunicationTemplates(templates);
        setCommunicationMessages(messages);
        setCommunicationConsents(consents);
        setCommunicationGuests(profiles);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load resort data");
    }
  }, [
    active,
    bookingFilter,
    bookingStatus,
    crmView,
    guestSearch,
    guestSegment,
    guestCountryFilter,
    guestMarketingFilter,
    inventoryStart,
    profile.permissions,
  ]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (dashboard?.resort.timezone) {
      setInventoryStart(dateInTimezone(dashboard.resort.timezone));
    }
  }, [dashboard?.resort.timezone]);

  async function perform(action: () => Promise<void>, success?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (success) setNotice(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }

  function formSubmit(
    event: FormEvent<HTMLFormElement>,
    action: () => Promise<void>,
    success: string,
  ) {
    event.preventDefault();
    void perform(action, success);
  }

  async function openBooking(booking: Booking) {
    await perform(async () =>
      setSelectedBooking(await api<Booking>(`${OPS}/bookings/${booking.id}`)),
    );
  }

  function bookingTable(rows: Booking[]) {
    return (
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Guest & reference</th>
              <th>Stay</th>
              <th>Room</th>
              <th>Reservation</th>
              <th>Payment</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((booking) => (
              <tr
                key={booking.id}
                onClick={() => void openBooking(booking)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void openBooking(booking);
                }}
                tabIndex={0}
              >
                <td>
                  <strong>
                    {booking.guest.firstName} {booking.guest.lastName}
                  </strong>
                  <small>{booking.reference}</small>
                </td>
                <td>
                  {dateLabel(booking.checkIn)} — {dateLabel(booking.checkOut)}
                </td>
                <td>
                  {booking.items
                    .map((item) => `${item.quantity} × ${item.roomType.name}`)
                    .join(", ") || "—"}
                </td>
                <td>
                  <span className={`ops-badge status-${booking.status}`}>
                    {booking.status.replaceAll("_", " ")}
                  </span>
                </td>
                <td>{booking.paymentStatus.replaceAll("_", " ")}</td>
                <td>{money(booking.total, booking.currency)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td className="ops-empty" colSpan={6}>
                  No reservations match this view.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  function overviewPanel(data: DashboardData | null, reportMode = false) {
    if (!data) return <div className="ops-card ops-empty">Loading live resort metrics…</div>;
    const { metrics } = data;
    const cards = [
      {
        label: "Reservations",
        value: metrics.totalReservations.toLocaleString(),
        detail: "Active and upcoming stays",
        icon: "▤",
      },
      {
        label: "Arrivals today",
        value: String(metrics.arrivalsToday),
        detail: `For ${dateLabel(data.asOf)}`,
        icon: "↘",
      },
      {
        label: "Departures today",
        value: String(metrics.departuresToday),
        detail: "Guest check-outs",
        icon: "↗",
      },
      {
        label: "Occupancy today",
        value: `${metrics.occupancy.toFixed(1)}%`,
        detail: "Of active physical rooms",
        icon: "◉",
      },
      ...(metrics.monthlyRevenue !== null
        ? [
            {
              label: "Monthly revenue",
              value: money(metrics.monthlyRevenue, currency),
              detail: "Settled payments this month",
              icon: "＄",
            },
            {
              label: "Outstanding",
              value: money(metrics.outstandingPayments, currency),
              detail: "Unpaid reservation balances",
              icon: "◷",
            },
            {
              label: "Average daily rate",
              value: money(metrics.averageDailyRate, currency),
              detail: "Revenue per sold room-night",
              icon: "◇",
            },
            {
              label: "RevPAR",
              value: money(metrics.revenuePerAvailableRoom, currency),
              detail: "Revenue per available room-night",
              icon: "▥",
            },
          ]
        : []),
    ];
    return (
      <>
        <div className="ops-metric-grid">
          {cards.map((card) => (
            <article className="ops-metric" key={card.label}>
              <div className="ops-metric-top">
                <span>{card.label}</span>
                <b>{card.icon}</b>
              </div>
              <strong>{card.value}</strong>
              <small>{card.detail}</small>
            </article>
          ))}
        </div>
        <div className="ops-overview-columns">
          <article className="ops-card">
            <div className="ops-card-heading">
              <div>
                <p className="ops-kicker">BOOKING MIX</p>
                <h2>Reservation sources</h2>
              </div>
            </div>
            {data.bookingSources.length ? (
              data.bookingSources.map((source) => {
                const total = data.bookingSources.reduce((sum, item) => sum + item.count, 0) || 1;
                return (
                  <div className="ops-source" key={source.source}>
                    <div>
                      <span>{source.source.replaceAll("_", " ")}</span>
                      <strong>{source.count}</strong>
                    </div>
                    <div className="ops-progress">
                      <span style={{ width: `${(source.count / total) * 100}%` }} />
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="ops-muted">No reservation source data yet.</p>
            )}
          </article>
          <article className="ops-card ops-arrival-card">
            <div className="ops-card-heading">
              <div>
                <p className="ops-kicker">NEXT 7 DAYS</p>
                <h2>Arrival & departure board</h2>
              </div>
            </div>
            <div className="ops-board-columns">
              <div>
                <h3>Arrivals</h3>
                {data.upcomingArrivals.slice(0, 5).map((booking) => (
                  <div className="ops-board-row" key={booking.id}>
                    <span className="ops-date-chip">{dateLabel(booking.checkIn)}</span>
                    <span>
                      <strong>
                        {booking.guest.firstName} {booking.guest.lastName}
                      </strong>
                      <small>{booking.reference}</small>
                    </span>
                  </div>
                ))}
              </div>
              <div>
                <h3>Departures</h3>
                {data.upcomingDepartures.slice(0, 5).map((booking) => (
                  <div className="ops-board-row" key={booking.id}>
                    <span className="ops-date-chip">{dateLabel(booking.checkOut)}</span>
                    <span>
                      <strong>
                        {booking.guest.firstName} {booking.guest.lastName}
                      </strong>
                      <small>{booking.reference}</small>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </article>
        </div>
        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">{reportMode ? "PERFORMANCE" : "THE LATEST"}</p>
              <h2>{reportMode ? "Current month snapshot" : "Recent reservations"}</h2>
            </div>
            {reportMode && (
              <button className="ops-button quiet" onClick={() => exportCsv(data.recentBookings)}>
                Export report
              </button>
            )}
          </div>
          {bookingTable(data.recentBookings)}
        </article>
      </>
    );
  }

  function renderReservations() {
    return (
      <>
        <div className="ops-toolbar">
          <input
            aria-label="Search reservations"
            placeholder="Search guest, email or reference"
            value={bookingFilter}
            onChange={(event) => setBookingFilter(event.target.value)}
          />
          <select
            aria-label="Filter by reservation status"
            value={bookingStatus}
            onChange={(event) => setBookingStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {["pending", "confirmed", "checked_in", "checked_out", "cancelled", "no_show"].map(
              (status) => (
                <option key={status} value={status}>
                  {status.replaceAll("_", " ")}
                </option>
              ),
            )}
          </select>
          <button className="ops-button quiet" onClick={() => exportCsv(bookings)}>
            Export CSV
          </button>
          {can("bookings.manage") && (
            <button
              className="ops-button"
              onClick={() => setShowManualBooking((value) => !value)}
              disabled={!manualOptions}
            >
              {showManualBooking ? "Close form" : "＋ Create reservation"}
            </button>
          )}
        </div>
        {showManualBooking && manualOptions && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  const children = Number(form.get("children"));
                  const ageInput = String(form.get("childAges") ?? "").trim();
                  const childAges = ageInput
                    ? ageInput.split(",").map((age) => Number(age.trim()))
                    : [];
                  const [roomTypeId, ratePlanId] = String(form.get("selection")).split("|");
                  await api(
                    `${OPS}/bookings/manual`,
                    "POST",
                    {
                      resortSlug: manualOptions.resort.slug,
                      checkIn: form.get("checkIn"),
                      checkOut: form.get("checkOut"),
                      adults: Number(form.get("adults")),
                      children,
                      childAges,
                      guest: {
                        firstName: form.get("firstName"),
                        lastName: form.get("lastName"),
                        email: form.get("email"),
                        phone: form.get("phone"),
                      },
                      selections: [
                        {
                          roomTypeId,
                          ratePlanId,
                          quantity: Number(form.get("quantity")),
                          extraBeds: 0,
                        },
                      ],
                    },
                    { "Idempotency-Key": crypto.randomUUID() },
                  );
                  setShowManualBooking(false);
                  await reload();
                },
                "Manual reservation created.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">STAFF RESERVATION</p>
                <h2>Create a reservation</h2>
                <p>
                  Inventory is held transactionally; payment remains pending until recorded
                  separately.
                </p>
              </div>
            </div>
            <label>
              Check-in
              <input name="checkIn" type="date" required />
            </label>
            <label>
              Check-out
              <input name="checkOut" type="date" required />
            </label>
            <label>
              Adults
              <input name="adults" type="number" min="1" defaultValue="2" required />
            </label>
            <label>
              Children
              <input name="children" type="number" min="0" defaultValue="0" required />
            </label>
            <label>
              Child ages
              <input name="childAges" placeholder="Comma-separated, e.g. 4, 8" />
            </label>
            <label>
              Room category and rate plan
              <select name="selection" required>
                {manualOptions.roomTypes.flatMap((type) =>
                  type.ratePlans.map((plan) => (
                    <option key={plan.id} value={`${type.id}|${plan.id}`}>
                      {type.name} · {plan.name}
                    </option>
                  )),
                )}
              </select>
            </label>
            <label>
              Rooms
              <input name="quantity" type="number" min="1" defaultValue="1" required />
            </label>
            <label>
              Guest first name
              <input name="firstName" required />
            </label>
            <label>
              Guest last name
              <input name="lastName" required />
            </label>
            <label>
              Guest email
              <input name="email" type="email" />
            </label>
            <label>
              Guest phone
              <input name="phone" type="tel" />
            </label>
            <button
              className="ops-button"
              disabled={
                busy || manualOptions.roomTypes.every((type) => type.ratePlans.length === 0)
              }
            >
              Create reservation
            </button>
          </form>
        )}
        <article className="ops-card">{bookingTable(bookings)}</article>
        {selectedBooking && (
          <div className="ops-drawer-backdrop" onClick={() => setSelectedBooking(null)}>
            <aside
              className="ops-drawer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="reservation-details-title"
              onClick={(event) => event.stopPropagation()}
            >
              <header className="ops-drawer-header">
                <div>
                  <p className="ops-kicker">RESERVATION DETAILS</p>
                  <h2 id="reservation-details-title">
                    {selectedBooking.guest.firstName} {selectedBooking.guest.lastName}
                  </h2>
                  <p className="ops-drawer-identity">
                    <span>{selectedBooking.reference}</span>
                    <span>{selectedBooking.guest.email ?? "No email recorded"}</span>
                  </p>
                </div>
                <button
                  className="ops-close"
                  onClick={() => setSelectedBooking(null)}
                  aria-label="Close reservation details"
                >
                  ×
                </button>
              </header>
              <div className="ops-drawer-content">
                <dl className="ops-detail-grid" aria-label="Reservation summary">
                  <div>
                    <dt>Arrival</dt>
                    <dd>{dateLabel(selectedBooking.checkIn)}</dd>
                  </div>
                  <div>
                    <dt>Departure</dt>
                    <dd>{dateLabel(selectedBooking.checkOut)}</dd>
                  </div>
                  <div>
                    <dt>Payment status</dt>
                    <dd>{selectedBooking.paymentStatus}</dd>
                  </div>
                  <div>
                    <dt>Total</dt>
                    <dd>{money(selectedBooking.total, selectedBooking.currency)}</dd>
                  </div>
                </dl>
                <section className="ops-drawer-section">
                  <h3>Stay details</h3>
                  <div className="ops-reservation-room-list">
                    {selectedBooking.items.map((item, index) => (
                      <div className="ops-reservation-room" key={`${item.roomType.name}-${index}`}>
                        <span className="ops-reservation-room-count">{item.quantity}</span>
                        <span className="ops-reservation-room-info">
                          <strong>{item.roomType.name}</strong>
                          <small>
                            {item.room ? `Room ${item.room.roomNumber}` : "Room not assigned"}
                          </small>
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
                {can("bookings.manage") && (
                  <section className="ops-drawer-section">
                    <h3>Guest portal</h3>
                    <p className="ops-drawer-help">
                      Issue a private stay link for this reservation. Sharing it gives access to
                      guest details and service requests.
                    </p>
                    <button
                      className="ops-button quiet"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          const result = await api<{ guestPortalUrl: string; expiresAt: string }>(
                            `${OPS}/bookings/${selectedBooking.id}/guest-portal-link`,
                            "POST",
                            {},
                          );
                          setGuestPortalLink({
                            bookingId: selectedBooking.id,
                            url: result.guestPortalUrl,
                            expiresAt: result.expiresAt,
                          });
                        }, "Secure guest portal link issued. Share it privately with the guest.")
                      }
                    >
                      Issue guest portal link
                    </button>
                    {guestPortalLink?.bookingId === selectedBooking.id && (
                      <div className="ops-guest-link-result">
                        <p>
                          Link expires{" "}
                          <strong>{new Date(guestPortalLink.expiresAt).toLocaleString()}</strong>
                        </p>
                        <div>
                          <a
                            className="ops-button"
                            href={guestPortalLink.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open guest portal
                          </a>
                          <button
                            className="ops-button quiet"
                            onClick={() =>
                              void navigator.clipboard.writeText(guestPortalLink.url).then(
                                () => setNotice("Guest portal link copied."),
                                () => setError("Could not copy the guest portal link."),
                              )
                            }
                          >
                            Copy secure link
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
                {can("bookings.manage") && (
                  <section className="ops-drawer-section">
                    <h3>Reservation status</h3>
                    <label className="ops-drawer-status">
                      Status
                      <select
                        value={selectedBooking.status}
                        onChange={(event) =>
                          void perform(async () => {
                            await api(`${OPS}/bookings/${selectedBooking.id}/status`, "PATCH", {
                              status: event.target.value,
                            });
                            setSelectedBooking({ ...selectedBooking, status: event.target.value });
                            await reload();
                          }, "Reservation status updated.")
                        }
                      >
                        {[
                          "pending",
                          "confirmed",
                          "checked_in",
                          "checked_out",
                          "cancelled",
                          "no_show",
                        ].map((status) => (
                          <option key={status} value={status}>
                            {status.replaceAll("_", " ")}
                          </option>
                        ))}
                      </select>
                    </label>
                  </section>
                )}
              </div>
            </aside>
          </div>
        )}
      </>
    );
  }

  function renderGuestRequests() {
    const activeCount = guestRequests.filter((request) =>
      ["requested", "acknowledged", "in_progress"].includes(request.status),
    ).length;
    return (
      <>
        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">GUEST SELF-SERVICE</p>
              <h2>Guest requests {activeCount > 0 ? `· ${activeCount} need attention` : ""}</h2>
            </div>
            <button className="ops-button quiet" onClick={() => void reload()}>
              Refresh requests
            </button>
          </div>
          <p>
            New guest portal requests appear here for authorized resort staff. Updating a request
            records its operational status and audit history.
          </p>
          {guestRequests.length === 0 ? (
            <p>No guest requests have been submitted.</p>
          ) : (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Request</th>
                    <th>Guest / reservation</th>
                    <th>Details</th>
                    <th>Received</th>
                    <th>Status</th>
                    <th>Update</th>
                  </tr>
                </thead>
                <tbody>
                  {guestRequests.map((request) => (
                    <tr key={request.id}>
                      <td>{request.requestType.replaceAll("_", " ")}</td>
                      <td>
                        {request.guest
                          ? `${request.guest.firstName} ${request.guest.lastName}`
                          : "Guest"}
                        {request.booking && <small>{request.booking.reference}</small>}
                      </td>
                      <td>{JSON.stringify(request.details)}</td>
                      <td>{new Date(request.requestedAt).toLocaleString()}</td>
                      <td>{request.status.replaceAll("_", " ")}</td>
                      <td>
                        {can("bookings.manage") ? (
                          <select
                            aria-label={`Update ${request.requestType} request`}
                            value={request.status}
                            onChange={(event) =>
                              void perform(async () => {
                                await api(`${OPS}/guest-requests/${request.id}/status`, "PATCH", {
                                  status: event.target.value,
                                });
                                await reload();
                              }, "Guest request status updated.")
                            }
                          >
                            {[
                              "requested",
                              "acknowledged",
                              "in_progress",
                              "completed",
                              "declined",
                            ].map((status) => (
                              <option key={status} value={status}>
                                {status.replaceAll("_", " ")}
                              </option>
                            ))}
                          </select>
                        ) : (
                          "Read only"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>
      </>
    );
  }

  function renderRooms() {
    return (
      <>
        <div className="ops-room-page-heading">
          <div>
            <p className="ops-kicker">INVENTORY SETUP</p>
            <h2>Room categories &amp; rooms</h2>
            <p className="ops-muted">
              Organize room types, amenities, and physical room records. Availability and pricing
              are managed in their own sections.
            </p>
          </div>
          {can("rooms.manage") && (
            <button className="ops-button" onClick={() => setShowNewRoomType((value) => !value)}>
              {showNewRoomType ? "Close form" : "＋ New category"}
            </button>
          )}
        </div>
        {showNewRoomType && can("rooms.manage") && (
          <form
            className="ops-card ops-form-grid ops-room-create"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  await api(`${OPS}/room-types`, "POST", {
                    name: form.get("name"),
                    code: form.get("code"),
                    baseOccupancy: Number(form.get("baseOccupancy")),
                    maxOccupancy: Number(form.get("maxOccupancy")),
                    description: form.get("description"),
                    imageUrl: form.get("imageUrl"),
                  });
                  setShowNewRoomType(false);
                  await reload();
                },
                "Room category created.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">NEW CATEGORY</p>
                <h2>Create a room category</h2>
                <p>Set the room type details first. You can add physical rooms after saving.</p>
              </div>
              <button
                type="button"
                className="ops-button quiet"
                onClick={() => setShowNewRoomType(false)}
              >
                Cancel
              </button>
            </div>
            <label>
              Category name
              <input name="name" required />
            </label>
            <label>
              Code
              <input name="code" required />
            </label>
            <label>
              Base occupancy
              <input name="baseOccupancy" type="number" min="1" defaultValue="2" required />
            </label>
            <label>
              Maximum occupancy
              <input name="maxOccupancy" type="number" min="1" defaultValue="2" required />
            </label>
            <label className="ops-span-all">
              Description
              <input name="description" />
            </label>
            <label className="ops-span-all">
              Lead image URL
              <input name="imageUrl" type="url" placeholder="https://…" />
            </label>
            <div className="ops-room-form-actions ops-span-all">
              <button className="ops-button" disabled={busy}>
                Create category
              </button>
            </div>
          </form>
        )}
        {roomTypes.map((type) => (
          <article className="ops-card ops-room-card" key={type.id}>
            <header className="ops-room-category-header">
              <div className="ops-room-category-title">
                <p className="ops-kicker">
                  {type.code} · SLEEPS {type.maxOccupancy}
                </p>
                <h2>{type.name}</h2>
                {type.description && <p>{type.description}</p>}
              </div>
              <div className="ops-room-admin-actions">
                <span className="ops-count-pill">{type.rooms.length} rooms</span>
                {can("rooms.manage") && (
                  <>
                    <button
                      className="ops-button quiet"
                      onClick={() => setEditingRoomType(editingRoomType === type.id ? "" : type.id)}
                    >
                      {editingRoomType === type.id ? "Close editor" : "Edit category"}
                    </button>
                    <button
                      className="ops-danger"
                      onClick={() =>
                        void perform(async () => {
                          await api(`${OPS}/room-types/${type.id}`, "DELETE");
                          await reload();
                        }, "Room category archived.")
                      }
                    >
                      Archive
                    </button>
                  </>
                )}
              </div>
            </header>
            {editingRoomType === type.id && (
              <form
                className="ops-form-grid ops-room-edit-category"
                onSubmit={(event) =>
                  formSubmit(
                    event,
                    async () => {
                      const form = new FormData(event.currentTarget);
                      await api(`${OPS}/room-types/${type.id}`, "PATCH", {
                        name: form.get("name"),
                        code: form.get("code"),
                        baseOccupancy: Number(form.get("baseOccupancy")),
                        maxOccupancy: Number(form.get("maxOccupancy")),
                        description: form.get("description"),
                        imageUrl: form.get("imageUrl"),
                      });
                      setEditingRoomType("");
                      await reload();
                    },
                    "Room category updated.",
                  )
                }
              >
                <div className="ops-room-form-heading ops-span-all">
                  <h3>Edit category details</h3>
                  <p>Changes apply to this category and its room listings.</p>
                </div>
                <label>
                  Name
                  <input name="name" defaultValue={type.name} required />
                </label>
                <label>
                  Code
                  <input name="code" defaultValue={type.code} required />
                </label>
                <label>
                  Base occupancy
                  <input
                    name="baseOccupancy"
                    type="number"
                    min="1"
                    defaultValue={type.baseOccupancy}
                    required
                  />
                </label>
                <label>
                  Maximum occupancy
                  <input
                    name="maxOccupancy"
                    type="number"
                    min="1"
                    defaultValue={type.maxOccupancy}
                    required
                  />
                </label>
                <label className="ops-span-all">
                  Description
                  <input name="description" defaultValue={type.description ?? ""} />
                </label>
                <label className="ops-span-all">
                  Lead image URL
                  <input name="imageUrl" type="url" defaultValue={type.imageUrl ?? ""} />
                </label>
                <div className="ops-room-form-actions ops-span-all">
                  <button className="ops-button" disabled={busy}>
                    Save changes
                  </button>
                  <button
                    className="ops-button quiet"
                    type="button"
                    onClick={() => setEditingRoomType("")}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            <section className="ops-room-subsection">
              <div className="ops-room-subheading">
                <div>
                  <h3>Amenities</h3>
                  <p>Features shown for this room category.</p>
                </div>
                <span className="ops-room-section-count">{type.amenities.length}</span>
              </div>
              {type.amenities.length ? (
                <div className="ops-amenities">
                  {type.amenities.map((amenity) => (
                    <span key={amenity.id}>
                      {amenity.name}
                      {can("rooms.manage") && (
                        <button
                          aria-label={`Remove ${amenity.name}`}
                          onClick={() =>
                            void perform(async () => {
                              await api(`${OPS}/amenities/${amenity.id}`, "DELETE");
                              await reload();
                            }, "Amenity removed.")
                          }
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="ops-room-empty-note">No amenities added yet.</p>
              )}
              {can("rooms.manage") && (
                <form
                  className="ops-inline-form ops-room-add-amenity"
                  onSubmit={(event) =>
                    formSubmit(
                      event,
                      async () => {
                        const form = new FormData(event.currentTarget);
                        await api(`${OPS}/room-types/${type.id}/amenities`, "POST", {
                          name: form.get("name"),
                        });
                        await reload();
                      },
                      "Amenity added.",
                    )
                  }
                >
                  <input
                    name="name"
                    aria-label={`Add amenity to ${type.name}`}
                    placeholder="e.g. Ocean view"
                    required
                  />
                  <button className="ops-button quiet">Add amenity</button>
                </form>
              )}
            </section>
            <section className="ops-room-subsection">
              <div className="ops-room-subheading">
                <div>
                  <h3>Physical rooms</h3>
                  <p>Room numbers, housekeeping, and operational status.</p>
                </div>
                <span className="ops-room-section-count">{type.rooms.length}</span>
              </div>
              {!type.rooms.length && (
                <p className="ops-room-empty-note">
                  No physical rooms in this category yet. Add a room below.
                </p>
              )}
              <div className="ops-room-list">
                {type.rooms.map((room) => (
                  <div className="ops-room-item" key={room.id}>
                    <span>
                      <strong>Room {room.roomNumber}</strong>
                      <small>
                        {room.floor ? `Floor ${room.floor} · ` : ""}
                        {room.occupancyStatus.replaceAll("_", " ")}
                      </small>
                    </span>
                    {can("housekeeping.read") && (
                      <label className="ops-room-status-control">
                        Housekeeping
                        <select
                          aria-label={`Housekeeping status for room ${room.roomNumber}`}
                          value={room.housekeepingStatus}
                          disabled={!can("housekeeping.manage")}
                          onChange={(event) =>
                            void perform(async () => {
                              await api(`${OPS}/housekeeping/rooms/${room.id}/status`, "PATCH", {
                                status: event.target.value,
                              });
                              await reload();
                            }, "Housekeeping status updated.")
                          }
                        >
                          {["dirty", "cleaning", "clean", "inspected"].map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="ops-room-status-control">
                      Availability
                      <select
                        aria-label={`Availability status for room ${room.roomNumber}`}
                        value={room.status}
                        disabled={!can("rooms.manage")}
                        onChange={(event) =>
                          void perform(async () => {
                            await api(`${OPS}/rooms/${room.id}/status`, "PATCH", {
                              status: event.target.value,
                            });
                            await reload();
                          }, "Room availability updated.")
                        }
                      >
                        {["available", "maintenance", "out_of_order"].map((status) => (
                          <option key={status} value={status}>
                            {status.replaceAll("_", " ")}
                          </option>
                        ))}
                      </select>
                    </label>
                    {can("rooms.manage") && (
                      <details className="ops-room-edit">
                        <summary>Edit room</summary>
                        <form
                          onSubmit={(event) =>
                            formSubmit(
                              event,
                              async () => {
                                const form = new FormData(event.currentTarget);
                                await api(`${OPS}/rooms/${room.id}`, "PATCH", {
                                  roomNumber: form.get("roomNumber"),
                                  floor: form.get("floor"),
                                  roomTypeId: form.get("roomTypeId"),
                                });
                                await reload();
                              },
                              "Room details updated.",
                            )
                          }
                        >
                          <label>
                            Room number
                            <input
                              name="roomNumber"
                              aria-label="Room number"
                              defaultValue={room.roomNumber}
                              required
                            />
                          </label>
                          <label>
                            Floor
                            <input
                              name="floor"
                              aria-label="Floor"
                              defaultValue={room.floor ?? ""}
                            />
                          </label>
                          <label>
                            Room category
                            <select
                              name="roomTypeId"
                              aria-label="Room category"
                              defaultValue={type.id}
                            >
                              {roomTypes.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {option.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <div className="ops-room-form-actions">
                            <button className="ops-button quiet">Save room</button>
                            <button
                              type="button"
                              className="ops-danger"
                              onClick={() =>
                                void perform(async () => {
                                  await api(`${OPS}/rooms/${room.id}`, "DELETE");
                                  await reload();
                                }, "Room archived.")
                              }
                            >
                              Archive room
                            </button>
                          </div>
                        </form>
                      </details>
                    )}
                  </div>
                ))}
              </div>
              {can("rooms.manage") && (
                <form
                  className="ops-inline-form ops-room-add"
                  onSubmit={(event) =>
                    formSubmit(
                      event,
                      async () => {
                        const form = new FormData(event.currentTarget);
                        await api(`${OPS}/rooms`, "POST", {
                          roomTypeId: type.id,
                          roomNumber: form.get("roomNumber"),
                          floor: form.get("floor"),
                        });
                        await reload();
                      },
                      "Physical room added.",
                    )
                  }
                >
                  <label>
                    Room number
                    <input
                      name="roomNumber"
                      aria-label="Room number"
                      placeholder="e.g. 101"
                      required
                    />
                  </label>
                  <label>
                    Floor <span>(optional)</span>
                    <input name="floor" aria-label="Floor" placeholder="e.g. 1" />
                  </label>
                  <button className="ops-button quiet">Add room</button>
                </form>
              )}
            </section>
          </article>
        ))}
        {!roomTypes.length && (
          <div className="ops-card ops-empty">
            No room categories are configured for this resort.
          </div>
        )}
      </>
    );
  }

  function renderInventory() {
    const dates = Array.from({ length: 14 }, (_, index) =>
      todayStringFromISO(inventoryStart, index),
    );
    return (
      <>
        <div className="ops-toolbar">
          <label className="ops-date-label">
            Calendar start
            <input
              type="date"
              value={inventoryStart}
              onChange={(event) => setInventoryStart(event.target.value)}
            />
          </label>
          <p className="ops-muted">
            Edit availability from the inventory form below. Room counts are resort-scoped.
          </p>
        </div>
        <article className="ops-card">
          <div className="ops-table-wrap">
            <table className="ops-table ops-calendar">
              <thead>
                <tr>
                  <th>Room category</th>
                  {dates.map((date) => (
                    <th key={date}>{dateLabel(date)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roomTypes.map((type) => (
                  <tr key={type.id}>
                    <td>
                      <strong>{type.name}</strong>
                      <small>{type.code}</small>
                    </td>
                    {dates.map((date) => {
                      const row = inventory.find(
                        (entry) => entry.roomTypeId === type.id && entry.date.slice(0, 10) === date,
                      );
                      return (
                        <td key={date}>
                          <strong>{row?.availableCount ?? "—"}</strong>
                          <small>{row ? `${row.soldCount} sold` : "not set"}</small>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
        {can("inventory.manage") && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  await api(`${OPS}/inventory`, "PUT", {
                    roomTypeId: form.get("roomTypeId"),
                    date: form.get("date"),
                    totalCount: Number(form.get("totalCount")),
                    availableCount: Number(form.get("availableCount")),
                  });
                  await reload();
                },
                "Inventory date saved.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">AVAILABILITY CONTROL</p>
                <h2>Set room inventory</h2>
              </div>
            </div>
            <label>
              Room category
              <select name="roomTypeId" required>
                {roomTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input
                name="date"
                type="date"
                min={inventoryStart}
                max={dates[dates.length - 1]}
                required
              />
            </label>
            <label>
              Total rooms
              <input name="totalCount" type="number" min="0" required />
            </label>
            <label>
              Available
              <input name="availableCount" type="number" min="0" required />
            </label>
            <button className="ops-button" disabled={busy}>
              Save availability
            </button>
          </form>
        )}
      </>
    );
  }

  function renderPricing() {
    return (
      <>
        {can("rates.manage") && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  const optionalAmount = (name: string) => {
                    const value = form.get(name);
                    return value === null || value === "" ? undefined : Number(value);
                  };
                  await api(`${OPS}/rate-plans`, "POST", {
                    roomTypeId: form.get("roomTypeId"),
                    name: form.get("name"),
                    code: form.get("code"),
                    currency: form.get("currency"),
                    baseAmount: Number(form.get("baseAmount")),
                    ...(optionalAmount("weekdayAmount") === undefined
                      ? {}
                      : { weekdayAmount: optionalAmount("weekdayAmount") }),
                    ...(optionalAmount("weekendAmount") === undefined
                      ? {}
                      : { weekendAmount: optionalAmount("weekendAmount") }),
                    extraAdultAmount: Number(form.get("extraAdultAmount")),
                    childAmount: Number(form.get("childAmount")),
                    extraBedAmount: Number(form.get("extraBedAmount")),
                    mealPlan: form.get("mealPlan"),
                    cancellationPolicy: form.get("cancellationPolicy"),
                  });
                  await reload();
                },
                "Rate plan created.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">RATE MANAGEMENT</p>
                <h2>Create a rate plan</h2>
              </div>
            </div>
            <label>
              Room category
              <select name="roomTypeId" required>
                {roomTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Plan name
              <input name="name" required />
            </label>
            <label>
              Code
              <input name="code" required />
            </label>
            <label>
              Currency
              <input name="currency" defaultValue={currency} maxLength={3} required />
            </label>
            <label>
              Base nightly rate
              <input name="baseAmount" type="number" min="0.01" step="0.01" required />
            </label>
            <label>
              Weekday rate (optional)
              <input name="weekdayAmount" type="number" min="0" step="0.01" />
            </label>
            <label>
              Weekend rate (optional)
              <input name="weekendAmount" type="number" min="0" step="0.01" />
            </label>
            <label>
              Extra adult charge
              <input
                name="extraAdultAmount"
                type="number"
                min="0"
                step="0.01"
                defaultValue="0"
                required
              />
            </label>
            <label>
              Child charge
              <input
                name="childAmount"
                type="number"
                min="0"
                step="0.01"
                defaultValue="0"
                required
              />
            </label>
            <label>
              Extra bed charge
              <input
                name="extraBedAmount"
                type="number"
                min="0"
                step="0.01"
                defaultValue="0"
                required
              />
            </label>
            <label>
              Meal plan
              <select name="mealPlan" defaultValue="room_only">
                {[
                  "room_only",
                  "breakfast",
                  "half_board",
                  "full_board",
                  "all_inclusive",
                  "package",
                ].map((mealPlan) => (
                  <option key={mealPlan} value={mealPlan}>
                    {mealPlan.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            <label className="ops-span-all">
              Cancellation policy
              <textarea name="cancellationPolicy" rows={3} />
            </label>
            <button className="ops-button" disabled={busy}>
              Save rate plan
            </button>
          </form>
        )}
        <div className="ops-rate-grid">
          {ratePlans.map((plan) => (
            <article className="ops-card ops-rate-card" key={plan.id}>
              <div className="ops-card-heading">
                <div>
                  <p className="ops-kicker">
                    {plan.code} · {plan.roomType.name}
                  </p>
                  <h2>{plan.name}</h2>
                </div>
                <span className={`ops-badge status-${plan.status}`}>{plan.status}</span>
              </div>
              <strong className="ops-rate-price">
                {money(plan.baseAmount, plan.currency)} <small>/ night</small>
              </strong>
              {can("rates.manage") && (
                <details className="ops-rate-edit">
                  <summary>Edit rate plan</summary>
                  <form
                    onSubmit={(event) =>
                      formSubmit(
                        event,
                        async () => {
                          const form = new FormData(event.currentTarget);
                          await api(`${OPS}/rate-plans/${plan.id}`, "PATCH", {
                            baseAmount: Number(form.get("baseAmount")),
                            weekdayAmount:
                              form.get("weekdayAmount") === ""
                                ? null
                                : Number(form.get("weekdayAmount")),
                            weekendAmount:
                              form.get("weekendAmount") === ""
                                ? null
                                : Number(form.get("weekendAmount")),
                            extraAdultAmount: Number(form.get("extraAdultAmount")),
                            childAmount: Number(form.get("childAmount")),
                            extraBedAmount: Number(form.get("extraBedAmount")),
                            mealPlan: form.get("mealPlan"),
                            cancellationPolicy: form.get("cancellationPolicy"),
                            status: form.get("status"),
                          });
                          await reload();
                        },
                        "Rate plan updated.",
                      )
                    }
                  >
                    <label>
                      Nightly base rate
                      <input
                        name="baseAmount"
                        type="number"
                        min="0.01"
                        step="0.01"
                        defaultValue={Number(plan.baseAmount)}
                        required
                      />
                    </label>
                    <label>
                      Status
                      <select name="status" defaultValue={plan.status}>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </label>
                    <label>
                      Weekday rate
                      <input
                        name="weekdayAmount"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={plan.weekdayAmount ?? ""}
                      />
                    </label>
                    <label>
                      Weekend rate
                      <input
                        name="weekendAmount"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={plan.weekendAmount ?? ""}
                      />
                    </label>
                    <label>
                      Extra adult charge
                      <input
                        name="extraAdultAmount"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={Number(plan.extraAdultAmount)}
                        required
                      />
                    </label>
                    <label>
                      Child charge
                      <input
                        name="childAmount"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={Number(plan.childAmount)}
                        required
                      />
                    </label>
                    <label>
                      Extra bed charge
                      <input
                        name="extraBedAmount"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={Number(plan.extraBedAmount)}
                        required
                      />
                    </label>
                    <label>
                      Meal plan
                      <select name="mealPlan" defaultValue={plan.mealPlan}>
                        {[
                          "room_only",
                          "breakfast",
                          "half_board",
                          "full_board",
                          "all_inclusive",
                          "package",
                        ].map((mealPlan) => (
                          <option key={mealPlan} value={mealPlan}>
                            {mealPlan.replaceAll("_", " ")}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ops-span-all">
                      Cancellation policy
                      <textarea
                        name="cancellationPolicy"
                        rows={3}
                        defaultValue={plan.cancellationPolicy ?? ""}
                      />
                    </label>
                    <button className="ops-button quiet">Save plan</button>
                    <button
                      type="button"
                      className="ops-danger"
                      onClick={() =>
                        void perform(async () => {
                          await api(`${OPS}/rate-plans/${plan.id}`, "DELETE");
                          await reload();
                        }, "Rate plan archived.")
                      }
                    >
                      Archive
                    </button>
                  </form>
                </details>
              )}
              <div className="ops-season-list">
                <h3>Seasonal rates</h3>
                {plan.seasonalRates.map((season) => (
                  <p key={season.id}>
                    <span>
                      {dateLabel(season.startDate)} — {dateLabel(season.endDate)}
                    </span>
                    <strong>{money(season.amount, plan.currency)}</strong>
                    {can("rates.manage") && (
                      <button
                        className="ops-danger"
                        onClick={() =>
                          void perform(async () => {
                            await api(`${OPS}/seasonal-rates/${season.id}`, "DELETE");
                            await reload();
                          }, "Seasonal rate deactivated.")
                        }
                      >
                        Remove
                      </button>
                    )}
                  </p>
                ))}
                {!plan.seasonalRates.length && (
                  <p className="ops-muted">No seasonal pricing configured.</p>
                )}
              </div>
              {can("rates.manage") && (
                <form
                  className="ops-inline-form"
                  onSubmit={(event) =>
                    formSubmit(
                      event,
                      async () => {
                        const form = new FormData(event.currentTarget);
                        await api(`${OPS}/seasonal-rates`, "POST", {
                          ratePlanId: plan.id,
                          startDate: form.get("startDate"),
                          endDate: form.get("endDate"),
                          amount: Number(form.get("amount")),
                        });
                        await reload();
                      },
                      "Seasonal pricing saved.",
                    )
                  }
                >
                  <input name="startDate" type="date" aria-label="Season start" required />
                  <input name="endDate" type="date" aria-label="Season end" required />
                  <input
                    name="amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    aria-label="Seasonal nightly rate"
                    placeholder="Rate"
                    required
                  />
                  <button className="ops-button quiet">Add season</button>
                </form>
              )}
            </article>
          ))}
        </div>
      </>
    );
  }

  function renderGuests() {
    return (
      <>
        <div className="ops-toolbar">
          <div className="ops-toolbar">
            {(["guests", "enquiries", "privacy", "settings"] as const)
              .filter((view) =>
                view === "guests"
                  ? can("guests.read")
                  : view === "enquiries"
                    ? can("enquiries.read")
                    : view === "privacy"
                      ? can("guests.privacy.manage")
                      : can("guest.crm.settings.manage"),
              )
              .map((view) => (
                <button
                  className={`ops-button ${crmView === view ? "" : "quiet"}`}
                  key={view}
                  onClick={() => setCrmView(view)}
                >
                  {view === "guests"
                    ? "Guest profiles"
                    : view === "enquiries"
                      ? "Enquiries & leads"
                      : view === "privacy"
                        ? "Privacy requests"
                        : "CRM settings"}
                </button>
              ))}
          </div>
          {crmView === "guests" && can("guests.manage") && (
            <button className="ops-button" onClick={() => setShowNewGuest((value) => !value)}>
              {showNewGuest ? "Close form" : "＋ Add guest"}
            </button>
          )}
          {crmView === "guests" && can("guests.export") && (
            <button
              className="ops-button quiet"
              onClick={() =>
                void perform(async () => {
                  const response = await fetch(`${API}${OPS}/crm/guests/export.csv`, {
                    credentials: "include",
                  });
                  if (!response.ok) throw new Error(`Guest export failed (${response.status})`);
                  const url = URL.createObjectURL(await response.blob());
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "guest-export.csv";
                  link.click();
                  URL.revokeObjectURL(url);
                })
              }
            >
              Export CSV
            </button>
          )}
        </div>
        {crmView === "guests" && (
          <>
            <div className="ops-toolbar">
              <input
                aria-label="Search guests"
                placeholder="Search name, email or phone"
                value={guestSearch}
                onChange={(event) => setGuestSearch(event.target.value)}
              />
              <select
                aria-label="Guest segment"
                value={guestSegment}
                onChange={(event) => setGuestSegment(event.target.value)}
              >
                <option value="all">All guests</option>
                <option value="first_time">First-time guests</option>
                <option value="returning">Returning guests</option>
                <option value="families">Families</option>
                <option value="couples">Couples</option>
                <option value="corporate">Corporate guests</option>
                <option value="high_value">High-value guests</option>
                <option value="inactive">Inactive guests</option>
                <option value="international">International guests</option>
                <option value="vip">VIP guests</option>
              </select>
              <input
                aria-label="Filter guests by country"
                placeholder="Country"
                value={guestCountryFilter}
                onChange={(event) => setGuestCountryFilter(event.target.value)}
              />
              <select
                aria-label="Filter by marketing consent"
                value={guestMarketingFilter}
                onChange={(event) => setGuestMarketingFilter(event.target.value)}
              >
                <option value="">All consent states</option>
                <option value="true">Marketing opted in</option>
                <option value="false">No marketing consent</option>
              </select>
            </div>
            {can("guests.merge") && guestDuplicates.length > 0 && (
              <article className="ops-card">
                <div className="ops-card-heading">
                  <div>
                    <p className="ops-kicker">PROFILE QUALITY</p>
                    <h2>Potential duplicate profiles</h2>
                  </div>
                  <span>{guestDuplicates.length} matching contact group(s)</span>
                </div>
                {guestDuplicates.map((group, index) => (
                  <form
                    className="ops-toolbar"
                    key={`${group.kind}-${group.value}`}
                    onSubmit={(event) =>
                      formSubmit(
                        event,
                        async () => {
                          const form = new FormData(event.currentTarget);
                          await api(
                            `${OPS}/crm/guests/${String(form.get("sourceGuestId"))}/merge`,
                            "POST",
                            { targetGuestId: form.get("targetGuestId") },
                          );
                          await reload();
                        },
                        "Duplicate guest profiles merged.",
                      )
                    }
                  >
                    <span>
                      {group.kind}: {group.value}
                    </span>
                    <select
                      name="sourceGuestId"
                      aria-label={`Duplicate source ${index + 1}`}
                      defaultValue={group.guests[0].id}
                    >
                      {group.guests.map((guest) => (
                        <option key={guest.id} value={guest.id}>
                          Merge {guest.firstName} {guest.lastName}
                        </option>
                      ))}
                    </select>
                    <select
                      name="targetGuestId"
                      aria-label={`Profile to keep ${index + 1}`}
                      defaultValue={group.guests[1].id}
                    >
                      {group.guests.map((guest) => (
                        <option key={guest.id} value={guest.id}>
                          Keep {guest.firstName} {guest.lastName}
                        </option>
                      ))}
                    </select>
                    <button className="ops-button quiet" disabled={busy}>
                      Merge
                    </button>
                  </form>
                ))}
              </article>
            )}
            {showNewGuest && can("guests.manage") && (
              <form
                className="ops-card ops-form-grid"
                onSubmit={(event) =>
                  formSubmit(
                    event,
                    async () => {
                      const form = new FormData(event.currentTarget);
                      await api(`${OPS}/crm/guests`, "POST", {
                        firstName: form.get("firstName"),
                        lastName: form.get("lastName"),
                        email: form.get("email"),
                        phone: form.get("phone"),
                        country: form.get("country"),
                        preferredLanguage: form.get("preferredLanguage"),
                        guestType: form.get("guestType"),
                      });
                      setShowNewGuest(false);
                      await reload();
                    },
                    "Guest profile added or matched.",
                  )
                }
              >
                <label>
                  First name
                  <input name="firstName" required />
                </label>
                <label>
                  Last name
                  <input name="lastName" required />
                </label>
                <label>
                  Email
                  <input name="email" type="email" />
                </label>
                <label>
                  Phone
                  <input name="phone" type="tel" />
                </label>
                <label>
                  Country
                  <input name="country" />
                </label>
                <label>
                  Preferred language
                  <input name="preferredLanguage" />
                </label>
                <label>
                  Guest type
                  <select name="guestType">
                    <option value="individual">Individual</option>
                    <option value="family">Family</option>
                    <option value="couple">Couple</option>
                    <option value="corporate">Corporate</option>
                  </select>
                </label>
                <button className="ops-button" disabled={busy}>
                  Save guest
                </button>
              </form>
            )}
            <article className="ops-card">
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Guest</th>
                      <th>Contact</th>
                      <th>Bookings</th>
                      <th>Net spend</th>
                      <th>Country</th>
                      <th>Consent / segment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guests.map((guest) => (
                      <tr
                        key={guest.id}
                        onClick={() => {
                          setSelectedGuest(guest);
                          setGuestProfile(null);
                          void api<GuestProfile>(`${OPS}/crm/guests/${guest.id}`)
                            .then(setGuestProfile)
                            .catch((reason) =>
                              setError(
                                reason instanceof Error
                                  ? reason.message
                                  : "Could not load guest profile",
                              ),
                            );
                        }}
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            setSelectedGuest(guest);
                            void api<GuestProfile>(`${OPS}/crm/guests/${guest.id}`)
                              .then(setGuestProfile)
                              .catch((reason) =>
                                setError(
                                  reason instanceof Error
                                    ? reason.message
                                    : "Could not load guest profile",
                                ),
                              );
                          }
                        }}
                      >
                        <td>
                          <strong>
                            {guest.firstName} {guest.lastName}
                          </strong>
                          {guest.isVip && <small>VIP</small>}
                        </td>
                        <td>
                          {guest.email ?? "—"}
                          <small>{guest.phone ?? ""}</small>
                        </td>
                        <td>{guest.bookingCount}</td>
                        <td>{money(guest.totalSpending, currency)}</td>
                        <td>{guest.country ?? "—"}</td>
                        <td>
                          {guest.preference?.marketingConsent ? "Opted in" : "No marketing consent"}
                          <small>{guest.guestType}</small>
                        </td>
                      </tr>
                    ))}
                    {!guests.length && (
                      <tr>
                        <td className="ops-empty" colSpan={6}>
                          No guests found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
            {selectedGuest && (
              <div
                className="ops-drawer-backdrop"
                onClick={() => {
                  setSelectedGuest(null);
                  setGuestProfile(null);
                }}
              >
                <aside className="ops-drawer" onClick={(event) => event.stopPropagation()}>
                  <button
                    className="ops-close"
                    onClick={() => {
                      setSelectedGuest(null);
                      setGuestProfile(null);
                    }}
                    aria-label="Close guest details"
                  >
                    ×
                  </button>
                  <p className="ops-kicker">GUEST PROFILE</p>
                  <h2>
                    {selectedGuest.firstName} {selectedGuest.lastName}
                  </h2>
                  {!guestProfile ? (
                    <p>Loading guest history…</p>
                  ) : (
                    <>
                      <p>
                        {guestProfile.bookingCount} bookings ·{" "}
                        {money(guestProfile.totalSpending, currency)} net spend
                      </p>
                      {can("guests.manage") && (
                        <form
                          className="ops-form-grid"
                          onSubmit={(event) =>
                            formSubmit(
                              event,
                              async () => {
                                const form = new FormData(event.currentTarget);
                                let preferences: unknown = {};
                                const rawPreferences = String(form.get("preferences") ?? "").trim();
                                if (rawPreferences) preferences = JSON.parse(rawPreferences);
                                await api(`${OPS}/crm/guests/${guestProfile.id}`, "PATCH", {
                                  firstName: form.get("firstName"),
                                  lastName: form.get("lastName"),
                                  email: form.get("email"),
                                  phone: form.get("phone"),
                                  country: form.get("country"),
                                  preferredLanguage: form.get("preferredLanguage"),
                                  guestType: form.get("guestType"),
                                  isVip: form.get("isVip") === "on",
                                  marketingConsent: form.get("marketingConsent") === "on",
                                  preferredChannel: form.get("preferredChannel"),
                                  communicationNotes: form.get("communicationNotes"),
                                  preferences,
                                });
                                const refreshed = await api<GuestProfile>(
                                  `${OPS}/crm/guests/${guestProfile.id}`,
                                );
                                setGuestProfile(refreshed);
                                await reload();
                              },
                              "Guest profile updated.",
                            )
                          }
                        >
                          <label>
                            First name
                            <input
                              name="firstName"
                              defaultValue={guestProfile.firstName}
                              required
                            />
                          </label>
                          <label>
                            Last name
                            <input name="lastName" defaultValue={guestProfile.lastName} required />
                          </label>
                          <label>
                            Email
                            <input
                              name="email"
                              type="email"
                              defaultValue={guestProfile.email ?? ""}
                            />
                          </label>
                          <label>
                            Phone
                            <input name="phone" defaultValue={guestProfile.phone ?? ""} />
                          </label>
                          <label>
                            Country
                            <input name="country" defaultValue={guestProfile.country ?? ""} />
                          </label>
                          <label>
                            Preferred language
                            <input
                              name="preferredLanguage"
                              defaultValue={guestProfile.preferredLanguage ?? ""}
                            />
                          </label>
                          <label>
                            Guest type
                            <select name="guestType" defaultValue={guestProfile.guestType}>
                              <option value="individual">Individual</option>
                              <option value="family">Family</option>
                              <option value="couple">Couple</option>
                              <option value="corporate">Corporate</option>
                            </select>
                          </label>
                          <label>
                            Preferences (JSON)
                            <textarea
                              name="preferences"
                              defaultValue={JSON.stringify(
                                guestProfile.preference?.preferences ?? {},
                                null,
                                2,
                              )}
                              rows={4}
                            />
                          </label>
                          <label>
                            Preferred contact channel
                            <select
                              name="preferredChannel"
                              defaultValue={guestProfile.preference?.preferredChannel ?? "email"}
                            >
                              <option value="email">Email</option>
                              <option value="sms">SMS</option>
                              <option value="whatsapp">WhatsApp</option>
                              <option value="phone">Phone</option>
                            </select>
                          </label>
                          <label>
                            Communication notes
                            <textarea
                              name="communicationNotes"
                              defaultValue={guestProfile.preference?.communicationNotes ?? ""}
                              rows={2}
                            />
                          </label>
                          <label className="ops-inline-checkbox">
                            <input
                              name="isVip"
                              type="checkbox"
                              defaultChecked={guestProfile.isVip}
                            />{" "}
                            VIP guest
                          </label>
                          <label className="ops-inline-checkbox">
                            <input
                              name="marketingConsent"
                              type="checkbox"
                              defaultChecked={guestProfile.preference?.marketingConsent ?? false}
                            />{" "}
                            Marketing consent
                          </label>
                          <button className="ops-button" disabled={busy}>
                            Save profile
                          </button>
                        </form>
                      )}
                      {can("guests.manage") && (
                        <form
                          className="ops-form-grid"
                          onSubmit={(event) =>
                            formSubmit(
                              event,
                              async () => {
                                const form = new FormData(event.currentTarget);
                                await api(`${OPS}/crm/guests/${guestProfile.id}/notes`, "POST", {
                                  note: form.get("note"),
                                });
                                setGuestProfile(
                                  await api<GuestProfile>(`${OPS}/crm/guests/${guestProfile.id}`),
                                );
                              },
                              "Staff note saved.",
                            )
                          }
                        >
                          <label>
                            Staff note
                            <textarea name="note" rows={3} required />
                          </label>
                          <button className="ops-button" disabled={busy}>
                            Add note
                          </button>
                        </form>
                      )}
                      <h3>Booking history</h3>
                      <div className="ops-table-wrap">
                        <table className="ops-table">
                          <thead>
                            <tr>
                              <th>Stay</th>
                              <th>Status</th>
                              <th>Total</th>
                              <th>Source</th>
                            </tr>
                          </thead>
                          <tbody>
                            {guestProfile.bookings.map((booking) => (
                              <tr key={booking.id}>
                                <td>
                                  {booking.reference}
                                  <small>
                                    {dateLabel(booking.checkIn)} – {dateLabel(booking.checkOut)}
                                  </small>
                                </td>
                                <td>
                                  {booking.status} / {booking.paymentStatus}
                                </td>
                                <td>{money(booking.total, booking.currency)}</td>
                                <td>{booking.source}</td>
                              </tr>
                            ))}
                            {!guestProfile.bookings.length && (
                              <tr>
                                <td colSpan={4}>No bookings yet.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      <h3>Preferences, occasions & notes</h3>
                      {guestProfile.occasions.map((occasion) => (
                        <p key={occasion.id}>
                          {occasion.occasionType} · {dateLabel(occasion.occasionDate)}
                          {occasion.isAnnual ? " · annual" : ""}
                        </p>
                      ))}
                      {guestProfile.notes.map((note) => (
                        <p key={note.id}>
                          {note.note}
                          <small>
                            {note.author?.displayName ?? "Staff"} · {dateLabel(note.createdAt)}
                          </small>
                        </p>
                      ))}
                      {can("guests.manage") && (
                        <form
                          className="ops-form-grid"
                          onSubmit={(event) =>
                            formSubmit(
                              event,
                              async () => {
                                const form = new FormData(event.currentTarget);
                                await api(
                                  `${OPS}/crm/guests/${guestProfile.id}/occasions`,
                                  "POST",
                                  {
                                    occasionType: form.get("occasionType"),
                                    occasionDate: form.get("occasionDate"),
                                    isAnnual: form.get("isAnnual") === "on",
                                  },
                                );
                                setGuestProfile(
                                  await api<GuestProfile>(`${OPS}/crm/guests/${guestProfile.id}`),
                                );
                              },
                              "Special occasion saved.",
                            )
                          }
                        >
                          <label>
                            Occasion
                            <input
                              name="occasionType"
                              placeholder="Birthday, anniversary…"
                              required
                            />
                          </label>
                          <label>
                            Date
                            <input name="occasionDate" type="date" required />
                          </label>
                          <label className="ops-inline-checkbox">
                            <input name="isAnnual" type="checkbox" /> Repeats annually
                          </label>
                          <button className="ops-button" disabled={busy}>
                            Add occasion
                          </button>
                        </form>
                      )}
                      <h3>Consent history</h3>
                      {guestProfile.consents.map((consent) => (
                        <p key={consent.id}>
                          {consent.purpose}: {consent.granted ? "granted" : "revoked"} ·{" "}
                          {consent.source} · {dateLabel(consent.createdAt)}
                        </p>
                      ))}
                      <h3>Communication history</h3>
                      {guestProfile.notifications.map((item) => (
                        <p key={item.id}>
                          {item.channel} · {item.type} · {item.status}
                          <small>
                            {item.subject ?? item.body} · {dateLabel(item.createdAt)}
                          </small>
                        </p>
                      ))}
                      <h3>Enquiries & feedback</h3>
                      {guestProfile.enquiries.map((item) => (
                        <p key={item.id}>
                          {item.subject} · {item.status}
                          <small>{item.message}</small>
                        </p>
                      ))}
                      {guestProfile.bookings
                        .flatMap((booking) => booking.reviews)
                        .map((review) => (
                          <p key={review.id}>
                            Guest feedback · {review.rating}/5 · {review.comment ?? "No comment"}
                          </p>
                        ))}
                      <h3>OTA reservations</h3>
                      {guestProfile.otaReservations.map((reservation) => (
                        <p key={reservation.id}>
                          {reservation.externalReservationId} · {reservation.status} ·{" "}
                          {money(reservation.total, reservation.currency)}
                          <small>Received {dateLabel(reservation.receivedAt)}</small>
                        </p>
                      ))}
                      {can("guests.merge") && guests.length > 1 && (
                        <form
                          className="ops-form-grid"
                          onSubmit={(event) =>
                            formSubmit(
                              event,
                              async () => {
                                const form = new FormData(event.currentTarget);
                                await api(`${OPS}/crm/guests/${guestProfile.id}/merge`, "POST", {
                                  targetGuestId: form.get("targetGuestId"),
                                });
                                setSelectedGuest(null);
                                setGuestProfile(null);
                                await reload();
                              },
                              "Duplicate profile merged.",
                            )
                          }
                        >
                          <label>
                            Merge this duplicate into
                            <select name="targetGuestId" required>
                              {guests
                                .filter((guest) => guest.id !== guestProfile.id)
                                .map((guest) => (
                                  <option key={guest.id} value={guest.id}>
                                    {guest.firstName} {guest.lastName} ·{" "}
                                    {guest.email ?? guest.phone ?? guest.id}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <button className="ops-danger" disabled={busy}>
                            Merge profiles
                          </button>
                        </form>
                      )}
                    </>
                  )}
                </aside>
              </div>
            )}
          </>
        )}
        {crmView === "enquiries" && (
          <article className="ops-card">
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Guest</th>
                    <th>Enquiry</th>
                    <th>Contact</th>
                    <th>Status</th>
                    <th>Received</th>
                  </tr>
                </thead>
                <tbody>
                  {guestEnquiries.map((enquiry) => (
                    <tr key={enquiry.id}>
                      <td>
                        {enquiry.guest
                          ? `${enquiry.guest.firstName} ${enquiry.guest.lastName}`
                          : "Unknown"}
                      </td>
                      <td>
                        <strong>{enquiry.subject}</strong>
                        <small>{enquiry.message}</small>
                      </td>
                      <td>
                        {enquiry.contactEmail ?? "—"}
                        <small>{enquiry.contactPhone ?? ""}</small>
                      </td>
                      <td>
                        {can("enquiries.manage") ? (
                          <select
                            aria-label={`Update status for ${enquiry.subject}`}
                            value={enquiry.status}
                            onChange={(event) =>
                              void perform(async () => {
                                await api(`${OPS}/crm/enquiries/${enquiry.id}`, "PATCH", {
                                  status: event.target.value,
                                });
                                await reload();
                              }, "Enquiry status updated.")
                            }
                          >
                            {["new", "in_progress", "converted", "closed", "spam"].map((status) => (
                              <option key={status}>{status}</option>
                            ))}
                          </select>
                        ) : (
                          enquiry.status
                        )}
                      </td>
                      <td>
                        {dateLabel(enquiry.createdAt)} · {enquiry.source}
                      </td>
                    </tr>
                  ))}
                  {!guestEnquiries.length && (
                    <tr>
                      <td className="ops-empty" colSpan={5}>
                        No enquiries found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>
        )}
        {crmView === "privacy" && (
          <>
            <form
              className="ops-card ops-form-grid"
              onSubmit={(event) =>
                formSubmit(
                  event,
                  async () => {
                    const form = new FormData(event.currentTarget);
                    await api(`${OPS}/crm/privacy-requests`, "POST", {
                      guestId: form.get("guestId"),
                      requestType: form.get("requestType"),
                    });
                    await reload();
                  },
                  "Privacy request created for review.",
                )
              }
            >
              <label>
                Guest
                <select name="guestId" required>
                  {guests.map((guest) => (
                    <option key={guest.id} value={guest.id}>
                      {guest.firstName} {guest.lastName} · {guest.email ?? guest.phone ?? guest.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Request type
                <select name="requestType">
                  <option value="access">Data access</option>
                  <option value="deletion">Deletion</option>
                </select>
              </label>
              <button className="ops-button" disabled={busy || !guests.length}>
                Create request
              </button>
            </form>
            <article className="ops-card">
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Guest</th>
                      <th>Request</th>
                      <th>Submitted</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guestPrivacyRequests.map((item) => (
                      <tr key={item.id}>
                        <td>
                          {item.guest
                            ? `${item.guest.firstName} ${item.guest.lastName} · ${item.guest.email ?? ""}`
                            : "Profile unavailable"}
                        </td>
                        <td>{item.requestType}</td>
                        <td>{dateLabel(item.requestedAt)}</td>
                        <td>{item.status}</td>
                        <td>
                          {["pending", "in_review"].includes(item.status) && (
                            <div className="ops-toolbar">
                              <button
                                className="ops-button quiet"
                                onClick={() =>
                                  void perform(async () => {
                                    await api(`${OPS}/crm/privacy-requests/${item.id}`, "PATCH", {
                                      status: "in_review",
                                    });
                                    await reload();
                                  }, "Request marked in review.")
                                }
                              >
                                Review
                              </button>
                              <button
                                className="ops-button"
                                onClick={() => {
                                  if (
                                    item.requestType === "deletion" &&
                                    !window.confirm(
                                      "Complete deletion by anonymizing guest profile data while preserving booking and financial records?",
                                    )
                                  )
                                    return;
                                  void perform(async () => {
                                    await api(`${OPS}/crm/privacy-requests/${item.id}`, "PATCH", {
                                      status: "completed",
                                      resolutionNotes: "Reviewed and completed by resort staff.",
                                    });
                                    await reload();
                                  }, "Privacy request completed.");
                                }}
                              >
                                Complete
                              </button>
                              <button
                                className="ops-danger"
                                onClick={() =>
                                  void perform(async () => {
                                    await api(`${OPS}/crm/privacy-requests/${item.id}`, "PATCH", {
                                      status: "rejected",
                                      resolutionNotes:
                                        "Unable to complete this request; guest must be contacted.",
                                    });
                                    await reload();
                                  }, "Privacy request rejected.")
                                }
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!guestPrivacyRequests.length && (
                      <tr>
                        <td className="ops-empty" colSpan={5}>
                          No privacy requests are waiting.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </>
        )}
        {crmView === "settings" && guestCRMSettings && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  await api(`${OPS}/crm/settings`, "PATCH", {
                    country: form.get("country"),
                    inactiveDays: Number(form.get("inactiveDays")),
                    highValueSpendThreshold: form.get("highValueSpendThreshold") || null,
                    profileRetentionDays: form.get("profileRetentionDays") || null,
                    enquiryRetentionDays: form.get("enquiryRetentionDays") || null,
                    communicationRetentionDays: form.get("communicationRetentionDays") || null,
                  });
                  await reload();
                },
                "CRM settings saved.",
              )
            }
          >
            <p className="ops-kicker">PROPERTY CRM POLICY</p>
            <p>
              Retention is disabled until a schedule is configured. Scheduled retention redacts
              personal data; booking and financial records remain available for legal and accounting
              obligations.
            </p>
            <label>
              Property country
              <input name="country" defaultValue={guestCRMSettings.country ?? ""} />
            </label>
            <label>
              Inactive guest after (days)
              <input
                name="inactiveDays"
                type="number"
                min="1"
                defaultValue={guestCRMSettings.inactiveDays}
                required
              />
            </label>
            <label>
              High-value spending threshold
              <input
                name="highValueSpendThreshold"
                type="number"
                min="0"
                step="0.01"
                defaultValue={guestCRMSettings.highValueSpendThreshold ?? ""}
              />
            </label>
            <label>
              Profile retention (days)
              <input
                name="profileRetentionDays"
                type="number"
                min="1"
                defaultValue={guestCRMSettings.profileRetentionDays ?? ""}
              />
            </label>
            <label>
              Enquiry retention (days)
              <input
                name="enquiryRetentionDays"
                type="number"
                min="1"
                defaultValue={guestCRMSettings.enquiryRetentionDays ?? ""}
              />
            </label>
            <label>
              Communication retention (days)
              <input
                name="communicationRetentionDays"
                type="number"
                min="1"
                defaultValue={guestCRMSettings.communicationRetentionDays ?? ""}
              />
            </label>
            <button className="ops-button" disabled={busy}>
              Save CRM policy
            </button>
          </form>
        )}
      </>
    );
  }

  function renderCommunications() {
    const channelLabels: Record<CommunicationChannel, string> = {
      email: "Email",
      sms: "SMS",
      whatsapp: "WhatsApp",
    };
    const editingTemplate = communicationTemplates.find(
      (template) => template.id === editingCommunicationTemplate,
    );
    const configForm = (channel: CommunicationChannel) => {
      const saved = communicationConfigs.find((config) => config.channel === channel);
      return (
        <form
          className="ops-form-grid"
          key={`${channel}-${saved?.id ?? "new"}`}
          onSubmit={(event) =>
            formSubmit(
              event,
              async () => {
                const form = new FormData(event.currentTarget);
                const credentials: Record<string, string> = {};
                const fields =
                  channel === "email"
                    ? ["host", "port", "user", "password"]
                    : channel === "sms"
                      ? ["accountSid", "authToken", "fromNumber", "messagingServiceSid"]
                      : ["accessToken", "phoneNumberId", "graphApiVersion"];
                for (const field of fields) {
                  const value = String(form.get(field) ?? "").trim();
                  if (value) credentials[field] = value;
                }
                const payload: Record<string, unknown> = {
                  provider: channel === "email" ? "smtp" : channel === "sms" ? "twilio" : "meta",
                  senderId: form.get("senderId") || null,
                  senderName: form.get("senderName") || null,
                  senderAddress: form.get("senderAddress") || null,
                  enabled: form.has("enabled"),
                };
                if (!saved?.hasCredentials || Object.keys(credentials).length) {
                  payload.credentials = credentials;
                }
                await api(`/communications/config/${channel}`, "PUT", payload);
                await reload();
              },
              `${channelLabels[channel]} provider settings saved.`,
            )
          }
        >
          <label>
            Sender name
            <input name="senderName" defaultValue={saved?.senderName ?? ""} />
          </label>
          <label>
            Sender ID / number
            <input name="senderId" defaultValue={saved?.senderId ?? ""} />
          </label>
          <label>
            Sender address
            <input
              name="senderAddress"
              type={channel === "email" ? "email" : "text"}
              defaultValue={saved?.senderAddress ?? ""}
            />
          </label>
          {channel === "email" && (
            <>
              <label>
                SMTP host
                <input name="host" autoComplete="off" />
              </label>
              <label>
                SMTP port
                <input name="port" inputMode="numeric" placeholder="587" />
              </label>
              <label>
                SMTP user
                <input name="user" autoComplete="off" />
              </label>
              <label>
                SMTP password
                <input name="password" type="password" autoComplete="new-password" />
              </label>
            </>
          )}
          {channel === "sms" && (
            <>
              <label>
                Twilio account SID
                <input name="accountSid" autoComplete="off" />
              </label>
              <label>
                Twilio auth token
                <input name="authToken" type="password" autoComplete="new-password" />
              </label>
              <label>
                Twilio sender number
                <input name="fromNumber" placeholder="+15551234567" />
              </label>
              <label>
                Messaging Service SID
                <input name="messagingServiceSid" placeholder="MG..." />
              </label>
            </>
          )}
          {channel === "whatsapp" && (
            <>
              <label>
                Meta phone number ID
                <input name="phoneNumberId" autoComplete="off" />
              </label>
              <label>
                Meta Graph API version
                <input name="graphApiVersion" placeholder="vX.Y" />
              </label>
              <label className="ops-span-all">
                Meta access token
                <input name="accessToken" type="password" autoComplete="new-password" />
              </label>
            </>
          )}
          <label className="ops-checkbox">
            <input name="enabled" type="checkbox" defaultChecked={saved?.enabled ?? false} />
            Enable {channelLabels[channel]}
          </label>
          <button className="ops-button" disabled={busy || !can("communications.config")}>
            Save {channelLabels[channel]} configuration
          </button>
          {saved?.hasCredentials && (
            <span className="ops-muted">
              Credentials are stored encrypted; blank fields retain them.
            </span>
          )}
        </form>
      );
    };

    return (
      <>
        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">PROVIDER CONNECTIONS</p>
              <h2>Resort-specific senders</h2>
            </div>
          </div>
          <p className="ops-muted">
            Email uses SMTP, SMS uses Twilio, and WhatsApp uses Meta Cloud API. Configure
            COMMUNICATION_PUBLIC_API_URL for signed SMS delivery callbacks and email unsubscribe
            links.
          </p>
          {(["email", "sms", "whatsapp"] as const).map((channel) => (
            <details className="ops-card" key={channel} open={channel === "email"}>
              <summary>
                {channelLabels[channel]} ·{" "}
                {communicationConfigs.find((item) => item.channel === channel)?.enabled
                  ? "Enabled"
                  : "Not enabled"}
              </summary>
              {configForm(channel)}
            </details>
          ))}
        </article>

        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">TEMPLATE LIBRARY</p>
              <h2>{editingTemplate ? "Edit message template" : "Create a template"}</h2>
            </div>
          </div>
          <form
            className="ops-form-grid"
            key={editingTemplate?.id ?? "new-template"}
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  const payload = {
                    channel: form.get("channel"),
                    code: form.get("code"),
                    category: form.get("category"),
                    locale: form.get("locale"),
                    subject: form.get("subject"),
                    body: form.get("body"),
                    providerTemplateName: form.get("providerTemplateName"),
                    approvalStatus: form.get("approvalStatus"),
                    active: form.has("active"),
                  };
                  if (editingTemplate) {
                    await api(`/communications/templates/${editingTemplate.id}`, "PUT", payload);
                  } else {
                    await api("/communications/templates", "POST", payload);
                  }
                  setEditingCommunicationTemplate("");
                  await reload();
                },
                "Message template saved.",
              )
            }
          >
            <label>
              Channel
              <select name="channel" defaultValue={editingTemplate?.channel ?? "email"}>
                <option value="email">Email</option>
                <option value="sms">SMS</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
            </label>
            <label>
              Template code
              <input name="code" required defaultValue={editingTemplate?.code ?? ""} />
            </label>
            <label>
              Category
              <select name="category" defaultValue={editingTemplate?.category ?? "transactional"}>
                <option value="transactional">Transactional</option>
                <option value="operational">Operational</option>
                <option value="marketing">Marketing</option>
              </select>
            </label>
            <label>
              Language / locale
              <input name="locale" required defaultValue={editingTemplate?.locale ?? "en"} />
            </label>
            <label>
              Email subject
              <input name="subject" defaultValue={editingTemplate?.subject ?? ""} />
            </label>
            <label>
              WhatsApp approved template name
              <input
                name="providerTemplateName"
                defaultValue={editingTemplate?.providerTemplateName ?? ""}
              />
            </label>
            <label>
              WhatsApp approval
              <select
                name="approvalStatus"
                defaultValue={editingTemplate?.approvalStatus ?? "pending"}
              >
                <option value="pending">Pending</option>
                <option value="approved">Approved at Meta</option>
                <option value="rejected">Rejected</option>
                <option value="not_required">Not required (non-WhatsApp)</option>
              </select>
            </label>
            <label className="ops-span-all">
              Message body
              <textarea name="body" rows={5} required defaultValue={editingTemplate?.body ?? ""} />
              <small>
                Supported variables: {"{{guest.firstName}}"}, {"{{resort.name}}"},{" "}
                {"{{booking.reference}}"}, check-in/out, booking total/status and payment
                amount/reference/method.
              </small>
            </label>
            <label className="ops-checkbox">
              <input
                name="active"
                type="checkbox"
                defaultChecked={editingTemplate?.active ?? true}
              />
              Active
            </label>
            <button className="ops-button" disabled={busy || !can("communications.manage")}>
              {editingTemplate ? "Save template" : "Create template"}
            </button>
            {editingTemplate && (
              <button
                className="ops-button quiet"
                type="button"
                onClick={() => setEditingCommunicationTemplate("")}
              >
                Cancel edit
              </button>
            )}
          </form>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Channel</th>
                  <th>Language</th>
                  <th>Category</th>
                  <th>Provider approval</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {communicationTemplates.map((template) => (
                  <tr key={template.id}>
                    <td>{template.code}</td>
                    <td>{channelLabels[template.channel]}</td>
                    <td>{template.locale}</td>
                    <td>{template.category}</td>
                    <td>{template.approvalStatus}</td>
                    <td>
                      <button
                        className="ops-button quiet"
                        disabled={!can("communications.manage")}
                        onClick={() => setEditingCommunicationTemplate(template.id)}
                      >
                        Edit
                      </button>
                      <button
                        className="ops-button quiet"
                        disabled={busy || !can("communications.manage")}
                        onClick={() =>
                          void perform(async () => {
                            await api(`/communications/templates/${template.id}`, "DELETE");
                            await reload();
                          }, "Template deleted.")
                        }
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
                {!communicationTemplates.length && (
                  <tr>
                    <td className="ops-empty" colSpan={6}>
                      No templates configured.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">MANUAL MESSAGE</p>
              <h2>Send to a guest</h2>
            </div>
          </div>
          <form
            className="ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  const response = await api(
                    "/communications/messages",
                    "POST",
                    (() => {
                      const [channel, templateCode, locale] = String(
                        form.get("templateKey") ?? "",
                      ).split("|");
                      return {
                        guestId: form.get("guestId"),
                        channel,
                        templateCode,
                        locale,
                      };
                    })(),
                    { "idempotency-key": newIdempotencyKey() },
                  );
                  void response;
                  await reload();
                },
                "Message queued for delivery.",
              )
            }
          >
            <label>
              Guest
              <select name="guestId" required defaultValue="">
                <option value="" disabled>
                  Select a guest
                </option>
                {communicationGuests.map((guest) => (
                  <option value={guest.id} key={guest.id}>
                    {guest.firstName} {guest.lastName} ·{" "}
                    {guest.email ?? guest.phone ?? "No contact"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Channel and template
              <select name="templateKey" required defaultValue="">
                <option value="" disabled>
                  Select a template
                </option>
                {communicationTemplates
                  .filter((item) => item.active)
                  .map((template) => (
                    <option
                      value={`${template.channel}|${template.code}|${template.locale}`}
                      key={template.id}
                    >
                      {template.code} · {template.channel} · {template.locale}
                    </option>
                  ))}
              </select>
            </label>
            <button className="ops-button" disabled={busy || !can("communications.send")}>
              Queue message
            </button>
          </form>
        </article>

        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">CONSENT AND OPT-OUT</p>
              <h2>Channel-specific marketing consent</h2>
            </div>
          </div>
          {can("communications.consent") && (
            <form
              className="ops-form-grid"
              onSubmit={(event) =>
                formSubmit(
                  event,
                  async () => {
                    const form = new FormData(event.currentTarget);
                    await api(
                      `/communications/guests/${String(form.get("guestId"))}/consent`,
                      "PUT",
                      {
                        channel: form.get("channel"),
                        granted: form.get("granted") === "granted",
                      },
                    );
                    await reload();
                  },
                  "Consent preference recorded.",
                )
              }
            >
              <label>
                Guest
                <select name="guestId" required defaultValue="">
                  <option value="" disabled>
                    Select a guest
                  </option>
                  {communicationGuests.map((guest) => (
                    <option value={guest.id} key={guest.id}>
                      {guest.firstName} {guest.lastName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Channel
                <select name="channel" defaultValue="email">
                  <option value="email">Email</option>
                  <option value="sms">SMS</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>
              </label>
              <label>
                Consent
                <select name="granted" defaultValue="revoked">
                  <option value="granted">Opted in (record consent)</option>
                  <option value="revoked">Opted out</option>
                </select>
              </label>
              <button className="ops-button" disabled={busy}>
                Record preference
              </button>
            </form>
          )}
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Guest</th>
                  <th>Channel</th>
                  <th>Consent</th>
                  <th>Source</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {communicationConsents.map((consent, index) => (
                  <tr key={`${consent.guestId}-${consent.channel}-${consent.createdAt}-${index}`}>
                    <td>
                      {consent.guest.firstName} {consent.guest.lastName}
                    </td>
                    <td>{consent.channel}</td>
                    <td>{consent.granted ? "Opted in" : "Opted out"}</td>
                    <td>{consent.source}</td>
                    <td>{new Date(consent.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
                {!communicationConsents.length && (
                  <tr>
                    <td className="ops-empty" colSpan={5}>
                      No channel-specific consent recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">DELIVERY HISTORY</p>
              <h2>Recent guest messages</h2>
            </div>
          </div>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Guest</th>
                  <th>Channel</th>
                  <th>Template / type</th>
                  <th>Recipient</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {communicationMessages.map((message) => (
                  <tr key={message.id}>
                    <td>
                      {message.guest ? `${message.guest.firstName} ${message.guest.lastName}` : "—"}
                    </td>
                    <td>{channelLabels[message.channel]}</td>
                    <td>
                      {message.type}
                      {message.category ? <small>{message.category}</small> : null}
                    </td>
                    <td>{message.recipient ?? "—"}</td>
                    <td>{message.status}</td>
                    <td>{new Date(message.createdAt).toLocaleString()}</td>
                    <td>
                      {message.lastError ?? ""}
                      {message.status === "failed" && can("communications.send") && (
                        <button
                          className="ops-button quiet"
                          onClick={() =>
                            void perform(async () => {
                              await api(`/communications/messages/${message.id}/retry`, "POST", {});
                              await reload();
                            }, "Message retry queued.")
                          }
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!communicationMessages.length && (
                  <tr>
                    <td className="ops-empty" colSpan={7}>
                      No messages recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>
      </>
    );
  }

  function renderFinance() {
    return (
      <>
        {reconciliation && (
          <article className="ops-card">
            <div className="ops-card-heading">
              <div>
                <p className="ops-kicker">RECONCILIATION · LAST 30 DAYS</p>
                <h2>Financial summary</h2>
              </div>
            </div>
            <div className="ops-metric-grid">
              <div>
                <span>Payment records</span>
                <strong>{reconciliation.paymentCount}</strong>
              </div>
              <div>
                <span>Settled</span>
                <strong>{money(reconciliation.settledAmount, currency)}</strong>
              </div>
              <div>
                <span>Refunded</span>
                <strong>{money(reconciliation.refundedAmount, currency)}</strong>
              </div>
              <div>
                <span>Unmatched webhooks</span>
                <strong>{reconciliation.unmatchedWebhookEvents}</strong>
              </div>
            </div>
            {reconciliation.providers.length > 0 && (
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Currency</th>
                      <th>Status</th>
                      <th>Transactions</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconciliation.providers.map((row) => (
                      <tr key={`${row.provider}-${row.currency}-${row.status}`}>
                        <td>{row.provider}</td>
                        <td>{row.currency}</td>
                        <td>{row.status}</td>
                        <td>{row.count}</td>
                        <td>{money(row.amount, row.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        )}
        {can("payments.manage") && (
          <article className="ops-card">
            <div className="ops-card-heading">
              <div>
                <p className="ops-kicker">HOSTED CHECKOUT</p>
                <h2>Payment provider setup</h2>
              </div>
            </div>
            <p className="ops-info-note">
              Credentials and webhook secrets are encrypted and never shown after saving. Add the
              displayed webhook URL in the provider dashboard before enabling the gateway.
            </p>
            <form
              className="ops-form-grid"
              onSubmit={(event) =>
                formSubmit(
                  event,
                  async () => {
                    const form = new FormData(event.currentTarget);
                    const credentialNames =
                      gatewayProvider === "stripe"
                        ? ["secretKey"]
                        : gatewayProvider === "razorpay"
                          ? ["keyId", "keySecret"]
                          : ["clientId", "clientSecret"];
                    const credentials = Object.fromEntries(
                      credentialNames
                        .map((name) => [name, String(form.get(name) ?? "").trim()])
                        .filter((entry) => entry[1]),
                    );
                    await api(`${OPS}/payment-gateways/${gatewayProvider}`, "POST", {
                      environment: gatewayEnvironment,
                      enabled: gatewayEnabled,
                      credentials,
                      webhookSecret: form.get("webhookSecret"),
                      advanceAmount: gatewayAdvanceAmount || null,
                    });
                    await reload();
                  },
                  "Payment provider settings saved.",
                )
              }
            >
              <label>
                Provider
                <select
                  value={gatewayProvider}
                  onChange={(event) => setGatewayProvider(event.target.value)}
                >
                  <option value="stripe">Stripe</option>
                  <option value="razorpay">Razorpay</option>
                  <option value="cashfree">Cashfree</option>
                </select>
              </label>
              <label>
                Environment
                <select
                  name="environment"
                  value={gatewayEnvironment}
                  onChange={(event) => setGatewayEnvironment(event.target.value)}
                >
                  <option value="sandbox">Sandbox / test</option>
                  <option value="production">Production</option>
                </select>
              </label>
              {gatewayProvider === "stripe" && (
                <label className="ops-span-all">
                  Stripe secret key
                  <input name="secretKey" type="password" autoComplete="new-password" />
                </label>
              )}
              {gatewayProvider === "razorpay" && (
                <>
                  <label>
                    Razorpay key ID
                    <input name="keyId" type="password" autoComplete="new-password" />
                  </label>
                  <label>
                    Razorpay key secret
                    <input name="keySecret" type="password" autoComplete="new-password" />
                  </label>
                </>
              )}
              {gatewayProvider === "cashfree" && (
                <>
                  <label>
                    Cashfree client ID
                    <input name="clientId" type="password" autoComplete="new-password" />
                  </label>
                  <label>
                    Cashfree client secret
                    <input name="clientSecret" type="password" autoComplete="new-password" />
                  </label>
                </>
              )}
              <label className="ops-span-all">
                Webhook signing secret
                <input name="webhookSecret" type="password" autoComplete="new-password" />
              </label>
              <label>
                Optional advance amount
                <input
                  name="advanceAmount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={gatewayAdvanceAmount}
                  onChange={(event) => setGatewayAdvanceAmount(event.target.value)}
                />
              </label>
              <label className="ops-checkbox">
                <input
                  name="enabled"
                  type="checkbox"
                  checked={gatewayEnabled}
                  onChange={(event) => setGatewayEnabled(event.target.checked)}
                />
                Enable hosted checkout
              </label>
              <button className="ops-button" disabled={busy}>
                Save provider
              </button>
            </form>
            {gatewayConfigs.length > 0 && (
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Environment</th>
                      <th>Enabled</th>
                      <th>Webhook</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gatewayConfigs.map((gateway) => (
                      <tr key={gateway.id}>
                        <td>{gateway.provider}</td>
                        <td>{gateway.environment}</td>
                        <td>{gateway.enabled ? "Yes" : "No"}</td>
                        <td>
                          <code>{`${API.replace(/\/api\/v1$/, "")}${gateway.webhookPath}`}</code>
                        </td>
                        <td>
                          {gateway.enabled && (
                            <button
                              className="ops-button quiet"
                              disabled={busy}
                              onClick={() =>
                                void perform(async () => {
                                  await api(
                                    `${OPS}/payment-gateways/${gateway.id}/disable`,
                                    "POST",
                                  );
                                  await reload();
                                }, "Payment provider disabled.")
                              }
                            >
                              Disable
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        )}
        {can("payments.record") && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  await api(
                    `${OPS}/payments/manual`,
                    "POST",
                    {
                      bookingId: form.get("bookingId"),
                      amount: Number(form.get("amount")),
                      method: form.get("method"),
                      reference: form.get("reference"),
                    },
                    { "Idempotency-Key": newIdempotencyKey() },
                  );
                  await reload();
                },
                "Manual payment recorded.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">OFFLINE COLLECTION</p>
                <h2>Record a manual payment</h2>
              </div>
            </div>
            <label>
              Reservation
              <select name="bookingId" required>
                {paymentBookings.map((booking) => (
                  <option key={booking.id} value={booking.id}>
                    {booking.reference} · {booking.guest.firstName} {booking.guest.lastName} ·{" "}
                    {money(booking.total, booking.currency)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Amount
              <input name="amount" type="number" min="0.01" step="0.01" required />
            </label>
            <label>
              Method
              <select name="method" required>
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="card_terminal">Card terminal</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>
              Reference
              <input name="reference" maxLength={120} />
            </label>
            <button className="ops-button" disabled={busy || !paymentBookings.length}>
              Record payment
            </button>
          </form>
        )}
        {can("payments.refund") && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  const paymentId = String(form.get("paymentId"));
                  const payment = payments.find((item) => item.id === paymentId);
                  const manual = payment?.provider === "manual";
                  await api(
                    `${OPS}/refunds${manual ? "/manual" : ""}`,
                    "POST",
                    {
                      paymentId: form.get("paymentId"),
                      amount: Number(form.get("amount")),
                      reason: form.get("reason"),
                      reference: form.get("reference"),
                    },
                    { "Idempotency-Key": newIdempotencyKey() },
                  );
                  await reload();
                },
                "Refund request submitted. Verify gateway status if provider confirmation is delayed.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">REFUND REQUEST</p>
                <h2>Request a payment refund</h2>
              </div>
            </div>
            <label>
              Payment
              <select name="paymentId" required>
                {payments
                  .filter((payment) =>
                    ["paid", "succeeded", "captured", "completed"].includes(payment.status),
                  )
                  .map((payment) => (
                    <option key={payment.id} value={payment.id}>
                      {payment.booking.reference} · {payment.booking.guest.firstName}{" "}
                      {payment.booking.guest.lastName} · {money(payment.amount, payment.currency)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Amount
              <input name="amount" type="number" min="0.01" step="0.01" required />
            </label>
            <label className="ops-span-all">
              Reason
              <input name="reason" />
            </label>
            <label className="ops-span-all">
              Manual refund reference (optional)
              <input name="reference" maxLength={120} />
            </label>
            <button
              className="ops-button"
              disabled={
                busy ||
                !payments.some((payment) =>
                  ["paid", "succeeded", "captured", "completed"].includes(payment.status),
                )
              }
            >
              Submit refund
            </button>
          </form>
        )}
        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">COLLECTIONS</p>
              <h2>Payments</h2>
            </div>
          </div>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Reservation</th>
                  <th>Guest</th>
                  <th>Provider</th>
                  <th>Payment</th>
                  <th>Amount</th>
                  <th>Date</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id}>
                    <td>{payment.booking.reference}</td>
                    <td>
                      {payment.booking.guest.firstName} {payment.booking.guest.lastName}
                    </td>
                    <td>{payment.provider}</td>
                    <td>
                      <span className={`ops-badge status-${payment.status}`}>{payment.status}</span>
                    </td>
                    <td>{money(payment.amount, payment.currency)}</td>
                    <td>{dateLabel(payment.createdAt)}</td>
                    <td>
                      <button
                        className="ops-button quiet"
                        onClick={() => printPaymentReceipt(payment)}
                      >
                        Receipt
                      </button>
                      {can("payments.manage") &&
                        payment.provider !== "manual" &&
                        !["succeeded", "paid", "captured", "completed"].includes(
                          payment.status,
                        ) && (
                          <button
                            className="ops-button quiet"
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                await api(`${OPS}/payments/${payment.id}/reconcile`, "POST");
                                await reload();
                              }, "Payment status reconciled.")
                            }
                          >
                            Reconcile
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
        <article className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">REFUND REGISTER</p>
              <h2>Refunds</h2>
            </div>
          </div>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Reservation</th>
                  <th>Guest</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((refund) => (
                  <tr key={refund.id}>
                    <td>{refund.booking.reference}</td>
                    <td>
                      {refund.booking.guest.firstName} {refund.booking.guest.lastName}
                    </td>
                    <td>{refund.reason ?? "—"}</td>
                    <td>
                      <span className={`ops-badge status-${refund.status}`}>{refund.status}</span>
                    </td>
                    <td>{money(refund.amount, refund.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </>
    );
  }

  function renderOffers() {
    return (
      <>
        <form
          className="ops-card ops-form-grid"
          onSubmit={(event) =>
            formSubmit(
              event,
              async () => {
                const form = new FormData(event.currentTarget);
                await api(`${OPS}/coupons`, "POST", {
                  code: form.get("code"),
                  type: form.get("type"),
                  value: Number(form.get("value")),
                  maxUses: form.get("maxUses") ? Number(form.get("maxUses")) : null,
                  startAt: form.get("startAt") || null,
                  endAt: form.get("endAt") || null,
                });
                await reload();
              },
              "Offer created.",
            )
          }
        >
          <div className="ops-card-heading ops-span-all">
            <div>
              <p className="ops-kicker">PROMOTIONS</p>
              <h2>Create a coupon</h2>
            </div>
          </div>
          <label>
            Code
            <input name="code" required />
          </label>
          <label>
            Discount type
            <select name="type">
              <option value="percentage">Percentage</option>
              <option value="fixed">Fixed amount</option>
            </select>
          </label>
          <label>
            Value
            <input name="value" type="number" min="0.01" step="0.01" required />
          </label>
          <label>
            Maximum uses
            <input name="maxUses" type="number" min="1" />
          </label>
          <label>
            Starts
            <input name="startAt" type="datetime-local" />
          </label>
          <label>
            Ends
            <input name="endAt" type="datetime-local" />
          </label>
          <button className="ops-button" disabled={busy}>
            Save offer
          </button>
        </form>
        <div className="ops-coupon-grid">
          {coupons.map((coupon) => (
            <article className="ops-card ops-coupon" key={coupon.id}>
              <div className="ops-card-heading">
                <div>
                  <p className="ops-kicker">PROMO CODE</p>
                  <h2>{coupon.code}</h2>
                </div>
                <span className={`ops-badge status-${coupon.status}`}>{coupon.status}</span>
              </div>
              <strong>
                {coupon.type === "percentage"
                  ? `${coupon.value}% off`
                  : money(coupon.value, currency)}
              </strong>
              <p>
                {coupon.usedCount}
                {coupon.maxUses ? ` / ${coupon.maxUses}` : ""} uses
              </p>
              <div className="ops-inline-form">
                <button
                  className="ops-button quiet"
                  onClick={() =>
                    void perform(async () => {
                      await api(`${OPS}/coupons/${coupon.id}`, "PATCH", {
                        status: coupon.status === "active" ? "inactive" : "active",
                      });
                      await reload();
                    }, "Offer status updated.")
                  }
                >
                  {coupon.status === "active" ? "Pause" : "Activate"}
                </button>
                <button
                  className="ops-danger"
                  onClick={() =>
                    void perform(async () => {
                      await api(`${OPS}/coupons/${coupon.id}`, "DELETE");
                      await reload();
                    }, "Offer archived.")
                  }
                >
                  Archive
                </button>
              </div>
            </article>
          ))}
        </div>
      </>
    );
  }

  function renderStaff() {
    return (
      <article className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">PROPERTY TEAM</p>
            <h2>Staff & access</h2>
            <p>Staff access is scoped to this resort and their assigned permissions.</p>
          </div>
        </div>
        <div className="ops-staff-list">
          {staff.map((member) => (
            <div key={member.userId}>
              <span className="ops-avatar">
                {initials(member.user.displayName || member.user.email)}
              </span>
              <span className="ops-staff-name">
                <strong>{member.user.displayName || member.user.email}</strong>
                <small>{member.user.email}</small>
              </span>
              <span className={`ops-badge status-${member.status}`}>{member.status}</span>
              {can("staff.manage") && (
                <button
                  className="ops-button quiet"
                  onClick={() =>
                    void perform(async () => {
                      await api(`/auth/staff/${member.userId}/status`, "PATCH", {
                        status: member.status === "active" ? "inactive" : "active",
                      });
                      await reload();
                    }, "Staff status updated.")
                  }
                >
                  {member.status === "active" ? "Deactivate" : "Activate"}
                </button>
              )}
            </div>
          ))}
        </div>
        {can("staff.invite") && (
          <form
            className="ops-invite-form"
            onSubmit={(event) =>
              formSubmit(
                event,
                async () => {
                  const form = new FormData(event.currentTarget);
                  await api("/auth/staff/invitations", "POST", {
                    email: form.get("email"),
                    roleCode: form.get("roleCode"),
                  });
                  await reload();
                },
                "Invitation sent.",
              )
            }
          >
            <label>
              Invite by email
              <input name="email" type="email" required />
            </label>
            <label>
              Role
              <select name="roleCode">
                {[
                  "general_manager",
                  "reservation_manager",
                  "receptionist",
                  "accountant",
                  "marketing_manager",
                  "housekeeping_staff",
                  "maintenance_staff",
                ].map((role) => (
                  <option key={role} value={role}>
                    {role.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            <button className="ops-button" disabled={busy}>
              Send invitation
            </button>
          </form>
        )}
      </article>
    );
  }

  function renderConfiguration() {
    if (!config || !bookingSettings)
      return <div className="ops-card ops-empty">Loading resort settings…</div>;
    return (
      <>
        <form
          className="ops-card ops-config-form"
          onSubmit={(event) =>
            formSubmit(
              event,
              async () => {
                const form = new FormData(event.currentTarget);
                const saved = await api<ResortConfig>(`${OPS}/configuration`, "PATCH", {
                  name: form.get("name"),
                  timezone: form.get("timezone"),
                  currency: form.get("currency"),
                });
                setConfig(saved);
              },
              "Property settings saved.",
            )
          }
        >
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">PROPERTY PROFILE</p>
              <h2>Resort configuration</h2>
              <p>
                Timezone controls the local-day dashboard and currency formats financial metrics.
              </p>
            </div>
          </div>
          <label>
            Property name
            <input
              name="name"
              defaultValue={config.name}
              disabled={!can("resort.manage")}
              required
            />
          </label>
          <label>
            Property slug
            <input value={config.slug} disabled readOnly />
          </label>
          <label>
            IANA time zone
            <input
              name="timezone"
              defaultValue={config.timezone}
              placeholder="Asia/Kolkata"
              disabled={!can("resort.manage")}
              required
            />
          </label>
          <label>
            Currency code
            <input
              name="currency"
              defaultValue={config.currency}
              maxLength={3}
              disabled={!can("resort.manage")}
              required
            />
          </label>
          {can("resort.manage") && (
            <button className="ops-button" disabled={busy}>
              Save configuration
            </button>
          )}
        </form>
        <form
          className="ops-card ops-form-grid"
          onSubmit={(event) =>
            formSubmit(
              event,
              async () => {
                const form = new FormData(event.currentTarget);
                const saved = await api<BookingSettings>(`${OPS}/booking-settings`, "PATCH", {
                  taxRate: Number(form.get("taxRate")),
                  taxInclusive: form.has("taxInclusive"),
                  holdMinutes: Number(form.get("holdMinutes")),
                  childrenRequireAges: form.has("childrenRequireAges"),
                  weekendDays: form.getAll("weekendDays").map(Number),
                  cancellationPolicy: form.get("cancellationPolicy"),
                });
                setBookingSettings(saved);
              },
              "Booking and pricing settings saved.",
            )
          }
        >
          <div className="ops-card-heading ops-span-all">
            <div>
              <p className="ops-kicker">BOOKING RULES</p>
              <h2>Taxes, holds and policies</h2>
              <p>These server-side settings apply to availability quotes and booking holds.</p>
            </div>
          </div>
          <label>
            Tax rate (%)
            <input
              name="taxRate"
              type="number"
              min="0"
              max="100"
              step="0.01"
              defaultValue={Number(bookingSettings.taxRate)}
              disabled={!can("resort.manage")}
              required
            />
          </label>
          <label>
            Hold duration (minutes)
            <input
              name="holdMinutes"
              type="number"
              min="1"
              max="60"
              defaultValue={bookingSettings.holdMinutes}
              disabled={!can("resort.manage")}
              required
            />
          </label>
          <label className="ops-check-label">
            <input
              name="taxInclusive"
              type="checkbox"
              defaultChecked={bookingSettings.taxInclusive}
              disabled={!can("resort.manage")}
            />
            Rates include tax
          </label>
          <label className="ops-check-label">
            <input
              name="childrenRequireAges"
              type="checkbox"
              defaultChecked={bookingSettings.childrenRequireAges}
              disabled={!can("resort.manage")}
            />
            Require children's ages when booking
          </label>
          <fieldset className="ops-span-all">
            <legend>Weekend days</legend>
            {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map(
              (day, index) => (
                <label className="ops-check-label" key={day}>
                  <input
                    name="weekendDays"
                    type="checkbox"
                    value={index}
                    defaultChecked={bookingSettings.weekendDays.includes(index)}
                    disabled={!can("resort.manage")}
                  />
                  {day}
                </label>
              ),
            )}
          </fieldset>
          <label className="ops-span-all">
            Default cancellation policy
            <textarea
              name="cancellationPolicy"
              rows={4}
              defaultValue={bookingSettings.cancellationPolicy}
              disabled={!can("resort.manage")}
              required
            />
          </label>
          {can("resort.manage") && (
            <button className="ops-button" disabled={busy}>
              Save booking settings
            </button>
          )}
        </form>
      </>
    );
  }

  const content =
    active === "overview" ? (
      overviewPanel(dashboard)
    ) : active === "reservations" ? (
      renderReservations()
    ) : active === "guest-requests" ? (
      renderGuestRequests()
    ) : active === "operations" ? (
      <OperationsWorkboard
        api={api}
        canHousekeeping={can("housekeeping.read")}
        canMaintenance={can("maintenance.read")}
        canManageHousekeeping={can("housekeeping.manage")}
        canManageMaintenance={can("maintenance.manage")}
        canManageRooms={can("rooms.manage")}
      />
    ) : active === "automation" ? (
      <AutomationBuilder api={api} canManage={can("automation.manage")} />
    ) : active === "rooms" ? (
      renderRooms()
    ) : active === "inventory" ? (
      renderInventory()
    ) : active === "pricing" ? (
      renderPricing()
    ) : active === "guests" ? (
      renderGuests()
    ) : active === "communications" ? (
      renderCommunications()
    ) : active === "ai-concierge" ? (
      <AiConciergeAdmin api={api} canManage={can("ai.manage")} />
    ) : active === "channels" ? (
      <OtaChannelManager api={api} canManage={can("ota.manage")} canSync={can("ota.sync")} />
    ) : active === "finance" ? (
      renderFinance()
    ) : active === "offers" ? (
      renderOffers()
    ) : active === "staff" ? (
      renderStaff()
    ) : active === "reports" ? (
      <ReportsDashboard
        api={api}
        canFinance={can("reports.finance")}
        canViewStaff={can("staff.read")}
        resortName={dashboard?.resort.name ?? "Current resort"}
        refreshToken={reportsRefreshToken}
      />
    ) : (
      renderConfiguration()
    );

  return (
    <main className="ops-app">
      <aside className="ops-sidebar">
        <a className="ops-brand" href="/" aria-label="Velora Cove Resort admin home">
          <img className="ops-logo" src="/velora-cove-logo.svg" alt="Velora Cove" />
          <small>RESORT ADMIN</small>
        </a>
        <div className="ops-property-switch">
          <span className="ops-property-icon">⌂</span>
          <span>
            <small>PROPERTY</small>
            <strong>{dashboard?.resort.name ?? "Resort workspace"}</strong>
          </span>
        </div>
        <nav className="ops-nav" aria-label="Resort management">
          {navigationGroups.map((group) => {
            const visibleSections = group.sections.filter((section) => sections.includes(section));
            if (!visibleSections.length) return null;
            return (
              <div className="ops-nav-group" key={group.label}>
                <p className="ops-nav-group-label">{group.label}</p>
                {visibleSections.map((section) => (
                  <button
                    key={section}
                    className={active === section ? "active" : ""}
                    aria-current={active === section ? "page" : undefined}
                    onClick={() => setActive(section)}
                  >
                    <span>{sectionInfo[section].icon}</span>
                    {sectionInfo[section].label}
                    {active === section && <i />}
                  </button>
                ))}
              </div>
            );
          })}
          {(can("website.manage") || can("resort.manage")) && (
            <div className="ops-nav-group ops-nav-tools">
              <p className="ops-nav-group-label">Tools</p>
              {can("website.manage") && (
                <button onClick={onWebsite}>
                  <span>▧</span>Website studio
                </button>
              )}
              {can("resort.manage") && (
                <button onClick={onPackageManagement}>
                  <span>◇</span>Package & support
                </button>
              )}
            </div>
          )}
        </nav>
        <div className="ops-sidebar-bottom">
          <button onClick={onAccount}>
            <span>⚙</span>Account & security
          </button>
          <div className="ops-user-chip">
            <span className="ops-avatar">{initials(profile.displayName || profile.email)}</span>
            <span>
              <strong>{profile.displayName || profile.email}</strong>
              <small>{profile.roles.map((role) => role.replaceAll("_", " ")).join(", ")}</small>
            </span>
          </div>
        </div>
      </aside>
      <section className="ops-main">
        <header className="ops-topbar">
          <div>
            <p className="ops-breadcrumb">
              RESORTOS <span>/</span> {sectionInfo[active].label.toUpperCase()}
            </p>
            <h1>{currentTitle}</h1>
          </div>
          <div className="ops-top-actions">
            <span className="ops-live">
              <i /> Live data
            </span>
            <button
              className="ops-icon-button"
              aria-label="Refresh data"
              onClick={() =>
                active === "reports" ? setReportsRefreshToken((value) => value + 1) : void reload()
              }
            >
              ↻
            </button>
            <button className="ops-button quiet" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        </header>
        <div className="ops-content">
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
          {busy && (
            <div className="ops-loading">
              <span /> Saving changes…
            </div>
          )}
          {content}
        </div>
      </section>
    </main>
  );
}

function todayStringFromISO(value: string, offset: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
