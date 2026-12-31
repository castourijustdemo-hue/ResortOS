export const SETTLED_PAYMENT_STATUSES = ["paid", "succeeded", "captured", "completed"];
export const SETTLED_REFUND_STATUSES = ["succeeded", "completed"];
export const CANCELLED_BOOKING_STATUSES = ["cancelled", "no_show"];

export type ReportMoney = string | number | { toString(): string };

export type ReportItem = {
  roomTypeId: string;
  subtotal: ReportMoney;
  tax?: ReportMoney;
};

export type ReportPayment = {
  status: string;
  amount: ReportMoney;
  currency: string;
  refunds?: Array<{ status: string; amount: ReportMoney; currency: string }>;
};

export type ReportBooking = {
  id: string;
  status: string;
  source: string;
  currency: string;
  total: ReportMoney;
  createdAt: Date;
  checkIn: Date;
  checkOut: Date;
  guestId: string;
  items: ReportItem[];
  payments: ReportPayment[];
};

export type ReportTransaction = {
  status: string;
  amount: ReportMoney;
  currency: string;
  date: Date | null;
  booking?: Pick<ReportBooking, "source" | "items"> | null;
};

export type RecognizedItem = {
  subtotal: ReportMoney;
  currency: string;
  checkIn: Date;
  checkOut: Date;
};

export type CurrencyFinancials = {
  currency: string;
  grossBookingValue: number;
  collectedPayments: number;
  outstandingBalances: number;
  refunds: number;
  channelCommissions: number;
  recognizedRevenue: number;
  netRevenue: number;
};

export function toCents(value: ReportMoney): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function allocateToRoomType(
  amount: ReportMoney,
  items: ReportItem[],
  roomTypeId?: string,
): number {
  const cents = toCents(amount);
  if (!roomTypeId) return cents;
  const allRoomSubtotal = items.reduce((sum, item) => sum + toCents(item.subtotal), 0);
  if (allRoomSubtotal <= 0) return 0;
  const selectedRoomSubtotal = items
    .filter((item) => item.roomTypeId === roomTypeId)
    .reduce((sum, item) => sum + toCents(item.subtotal), 0);
  return Math.round((cents * selectedRoomSubtotal) / allRoomSubtotal);
}

export function allocateRecognizedRevenue(
  items: RecognizedItem[],
  from: string,
  to: string,
): Map<string, Map<string, number>> {
  const daily = new Map<string, Map<string, number>>();
  const fromMs = Date.parse(`${from}T00:00:00.000Z`);
  const toExclusiveMs = Date.parse(`${to}T00:00:00.000Z`) + 86_400_000;

  for (const item of items) {
    const stayStart = Date.parse(item.checkIn.toISOString().slice(0, 10) + "T00:00:00.000Z");
    const stayEnd = Date.parse(item.checkOut.toISOString().slice(0, 10) + "T00:00:00.000Z");
    const nights = Math.round((stayEnd - stayStart) / 86_400_000);
    if (nights < 1) continue;

    const subtotalCents = toCents(item.subtotal);
    const baseNightCents = Math.floor(subtotalCents / nights);
    const remainderCents = subtotalCents - baseNightCents * nights;
    const firstIncludedNight = Math.max(stayStart, fromMs);
    const lastIncludedNight = Math.min(stayEnd, toExclusiveMs);

    for (let night = firstIncludedNight; night < lastIncludedNight; night += 86_400_000) {
      const date = new Date(night).toISOString().slice(0, 10);
      const originalNightIndex = Math.round((night - stayStart) / 86_400_000);
      const amount = baseNightCents + (originalNightIndex < remainderCents ? 1 : 0);
      const currencyDays = daily.get(item.currency) ?? new Map<string, number>();
      currencyDays.set(date, (currencyDays.get(date) ?? 0) + amount);
      daily.set(item.currency, currencyDays);
    }
  }

  return daily;
}

function blankFinancials(currency: string): CurrencyFinancials {
  return {
    currency,
    grossBookingValue: 0,
    collectedPayments: 0,
    outstandingBalances: 0,
    refunds: 0,
    channelCommissions: 0,
    recognizedRevenue: 0,
    netRevenue: 0,
  };
}

function financialsFor(
  totals: Map<string, CurrencyFinancials>,
  currency: string,
): CurrencyFinancials {
  const existing = totals.get(currency);
  if (existing) return existing;
  const created = blankFinancials(currency);
  totals.set(currency, created);
  return created;
}

export function calculateFinancials(input: {
  resortCurrency: string;
  bookings: ReportBooking[];
  collectedPayments: ReportTransaction[];
  refunds: ReportTransaction[];
  commissions: ReportTransaction[];
  recognizedItems: RecognizedItem[];
  from: string;
  to: string;
  roomTypeId?: string;
}): {
  totals: CurrencyFinancials;
  byCurrency: CurrencyFinancials[];
  recognizedDaily: Map<string, Map<string, number>>;
} {
  const totals = new Map<string, CurrencyFinancials>();

  for (const booking of input.bookings) {
    const currencyTotals = financialsFor(totals, booking.currency);
    currencyTotals.grossBookingValue += allocateToRoomType(
      booking.total,
      booking.items,
      input.roomTypeId,
    );

    if (CANCELLED_BOOKING_STATUSES.includes(booking.status)) continue;
    const collected = booking.payments
      .filter(
        (payment) =>
          payment.currency === booking.currency &&
          SETTLED_PAYMENT_STATUSES.includes(payment.status),
      )
      .reduce((sum, payment) => sum + toCents(payment.amount), 0);
    const refunded = booking.payments
      .flatMap((payment) => payment.refunds ?? [])
      .filter(
        (refund) =>
          refund.currency === booking.currency && SETTLED_REFUND_STATUSES.includes(refund.status),
      )
      .reduce((sum, refund) => sum + toCents(refund.amount), 0);
    const outstanding = Math.max(0, toCents(booking.total) - collected + refunded);
    currencyTotals.outstandingBalances += allocateToRoomType(
      outstanding / 100,
      booking.items,
      input.roomTypeId,
    );
  }

  for (const payment of input.collectedPayments) {
    if (!SETTLED_PAYMENT_STATUSES.includes(payment.status)) continue;
    const amount = payment.booking
      ? allocateToRoomType(payment.amount, payment.booking.items, input.roomTypeId)
      : input.roomTypeId
        ? 0
        : toCents(payment.amount);
    financialsFor(totals, payment.currency).collectedPayments += amount;
  }

  for (const refund of input.refunds) {
    if (!SETTLED_REFUND_STATUSES.includes(refund.status)) continue;
    const amount = refund.booking
      ? allocateToRoomType(refund.amount, refund.booking.items, input.roomTypeId)
      : input.roomTypeId
        ? 0
        : toCents(refund.amount);
    financialsFor(totals, refund.currency).refunds += amount;
  }

  for (const commission of input.commissions) {
    const amount = commission.booking
      ? allocateToRoomType(commission.amount, commission.booking.items, input.roomTypeId)
      : input.roomTypeId
        ? 0
        : toCents(commission.amount);
    financialsFor(totals, commission.currency).channelCommissions += amount;
  }

  const recognizedDaily = allocateRecognizedRevenue(input.recognizedItems, input.from, input.to);
  for (const [currency, dates] of recognizedDaily) {
    const currencyTotals = financialsFor(totals, currency);
    currencyTotals.recognizedRevenue += [...dates.values()].reduce((sum, value) => sum + value, 0);
  }

  for (const currencyTotals of totals.values()) {
    currencyTotals.netRevenue =
      currencyTotals.recognizedRevenue - currencyTotals.refunds - currencyTotals.channelCommissions;
  }

  const byCurrency = [...totals.values()]
    .sort((left, right) => left.currency.localeCompare(right.currency))
    .map(
      (row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key,
            key === "currency" ? value : Number((Number(value) / 100).toFixed(2)),
          ]),
        ) as CurrencyFinancials,
    );

  const selectedTotals = byCurrency.find((row) => row.currency === input.resortCurrency);
  return {
    totals: selectedTotals ?? blankFinancials(input.resortCurrency),
    byCurrency,
    recognizedDaily,
  };
}
