import {
  allocateRecognizedRevenue,
  calculateFinancials,
  ReportBooking,
  ReportTransaction,
} from "./reports.calculations";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe("report calculations", () => {
  it("reconciles booking, payment, refund, commission, and stay transactions by currency", () => {
    const bookings: ReportBooking[] = [
      {
        id: "active",
        status: "checked_out",
        source: "direct",
        currency: "USD",
        total: "300.00",
        createdAt: date("2026-06-01"),
        checkIn: date("2026-06-02"),
        checkOut: date("2026-06-05"),
        guestId: "guest-a",
        items: [{ roomTypeId: "room-a", subtotal: "300.00" }],
        payments: [
          {
            status: "succeeded",
            amount: "100.00",
            currency: "USD",
            refunds: [{ status: "completed", amount: "20.00", currency: "USD" }],
          },
          { status: "pending", amount: "500.00", currency: "USD" },
        ],
      },
      {
        id: "cancelled",
        status: "cancelled",
        source: "ota",
        currency: "USD",
        total: "120.00",
        createdAt: date("2026-06-03"),
        checkIn: date("2026-06-10"),
        checkOut: date("2026-06-12"),
        guestId: "guest-b",
        items: [{ roomTypeId: "room-a", subtotal: "120.00" }],
        payments: [],
      },
    ];
    const collectedPayments: ReportTransaction[] = [
      {
        status: "succeeded",
        amount: "100.00",
        currency: "USD",
        date: date("2026-06-02"),
        booking: { source: "direct", items: bookings[0].items },
      },
      {
        status: "pending",
        amount: "500.00",
        currency: "USD",
        date: date("2026-06-02"),
        booking: { source: "direct", items: bookings[0].items },
      },
    ];
    const refunds: ReportTransaction[] = [
      {
        status: "completed",
        amount: "20.00",
        currency: "USD",
        date: date("2026-06-04"),
        booking: { source: "direct", items: bookings[0].items },
      },
    ];
    const commissions: ReportTransaction[] = [
      {
        status: "pending",
        amount: "15.00",
        currency: "USD",
        date: date("2026-06-04"),
        booking: { source: "direct", items: bookings[0].items },
      },
    ];

    const result = calculateFinancials({
      resortCurrency: "USD",
      bookings,
      collectedPayments,
      refunds,
      commissions,
      recognizedItems: [
        {
          subtotal: "300.00",
          currency: "USD",
          checkIn: date("2026-06-02"),
          checkOut: date("2026-06-05"),
        },
      ],
      from: "2026-06-01",
      to: "2026-06-30",
    });

    expect(result.totals).toEqual({
      currency: "USD",
      grossBookingValue: 420,
      collectedPayments: 100,
      outstandingBalances: 220,
      refunds: 20,
      channelCommissions: 15,
      recognizedRevenue: 300,
      netRevenue: 265,
    });
    expect(result.recognizedDaily.get("USD")).toEqual(
      new Map([
        ["2026-06-02", 10000],
        ["2026-06-03", 10000],
        ["2026-06-04", 10000],
      ]),
    );
  });

  it("allocates booking-level transactions proportionally for a room-category filter", () => {
    const items = [
      { roomTypeId: "room-a", subtotal: "200.00" },
      { roomTypeId: "room-b", subtotal: "100.00" },
    ];
    const result = calculateFinancials({
      resortCurrency: "USD",
      bookings: [
        {
          id: "mixed",
          status: "confirmed",
          source: "direct",
          currency: "USD",
          total: "330.00",
          createdAt: date("2026-06-01"),
          checkIn: date("2026-06-10"),
          checkOut: date("2026-06-12"),
          guestId: "guest-a",
          items,
          payments: [
            {
              status: "succeeded",
              amount: "150.00",
              currency: "USD",
              refunds: [],
            },
          ],
        },
      ],
      collectedPayments: [
        {
          status: "succeeded",
          amount: "150.00",
          currency: "USD",
          date: date("2026-06-02"),
          booking: { source: "direct", items },
        },
      ],
      refunds: [],
      commissions: [],
      recognizedItems: [],
      from: "2026-06-01",
      to: "2026-06-30",
      roomTypeId: "room-a",
    });

    expect(result.totals.grossBookingValue).toBe(220);
    expect(result.totals.collectedPayments).toBe(100);
    expect(result.totals.outstandingBalances).toBe(120);
  });

  it("keeps nightly rounding exact and clips recognized revenue to the requested stay dates", () => {
    const daily = allocateRecognizedRevenue(
      [
        {
          subtotal: "100.00",
          currency: "USD",
          checkIn: date("2026-06-01"),
          checkOut: date("2026-06-04"),
        },
      ],
      "2026-06-02",
      "2026-06-03",
    );

    expect(daily.get("USD")).toEqual(
      new Map([
        ["2026-06-02", 3333],
        ["2026-06-03", 3333],
      ]),
    );
  });
});
