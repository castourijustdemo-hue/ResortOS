"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Api = <T>(
  path: string,
  method?: string,
  data?: unknown,
  extraHeaders?: Record<string, string>,
) => Promise<T>;

type FinancialTotals = {
  currency: string;
  grossBookingValue: number;
  collectedPayments: number;
  outstandingBalances: number;
  refunds: number;
  channelCommissions: number;
  recognizedRevenue: number;
  netRevenue: number;
};
type RevenuePoint = {
  date?: string;
  period?: string;
  grossBookingValue: number;
  collectedPayments: number;
  refunds: number;
  channelCommissions: number;
  recognizedRevenue: number;
};
type SourceRow = {
  source: string;
  label: string;
  bookings: number;
  grossBookingValue: number | null;
  currency: string;
};
type ReportsData = {
  resort: { id: string; name: string; currency: string; timezone: string };
  filters: { from: string; to: string; roomTypeId: string | null; channel: string | null };
  options: {
    roomTypes: Array<{ id: string; name: string }>;
    channels: Array<{ value: string; label: string; type: string }>;
  };
  definitions: {
    grossBookingValue: string;
    collectedPayments: string;
    refunds: string;
    channelCommissions: string;
    recognizedRevenue: string;
    netRevenue: string;
    outstandingBalances: string;
    occupancy: string;
    seasonalOccupancy: string;
  };
  financial: null | {
    currency: string;
    totals: FinancialTotals;
    byCurrency: FinancialTotals[];
    daily: RevenuePoint[];
    weekly: RevenuePoint[];
    monthly: RevenuePoint[];
    bookingSources: SourceRow[];
    commissionByChannel: Array<{
      channel: string;
      currency: string;
      commission: number;
      statuses: Record<string, number>;
    }>;
  };
  occupancy: {
    daily: Array<{
      date: string;
      totalRooms: number;
      soldRooms: number;
      availableRooms: number;
      blockedRooms: number;
      occupancyRate: number | null;
      inventoryTracked: boolean;
    }>;
    monthly: Array<{
      month: string;
      totalRoomNights: number;
      soldRoomNights: number;
      availableRoomNights: number;
      blockedRoomNights: number;
      occupancyRate: number | null;
    }>;
    roomCategories: Array<{
      roomTypeId: string;
      roomTypeName: string;
      totalRoomNights: number;
      soldRoomNights: number;
      availableRoomNights: number;
      blockedRoomNights: number;
      occupancyRate: number | null;
      recognizedRevenue: number | null;
      currency: string;
      inventoryTracked: boolean;
    }>;
  };
  bookings: {
    total: number;
    active: number;
    cancelled: number;
    direct: number;
    ota: number;
    cancellationRate: number | null;
    averageLeadTimeDays: number | null;
    averageLengthOfStayNights: number | null;
    averageBookingValue: number | null;
    currency: string;
    sourceBreakdown: SourceRow[];
    conversion: {
      websiteSessionsTracked: boolean;
      bookingConversionRate: number | null;
      bookingConversionNote: string;
    };
  };
  marketing: {
    enquiryConversion: {
      enquiries: number;
      guestLinkedEnquiries: number;
      convertedGuests: number;
      rate: number | null;
      attributionNote: string;
    };
    guestAcquisitionSource: Array<{ source: string; guests: number }>;
    repeatGuestRate: number | null;
    repeatGuestCount: number;
    bookedGuestCount: number;
    guestSegments: Array<{ segment: string; guests: number }>;
    campaigns: Array<{
      name: string;
      channel: string;
      status: string;
      startAt: string | null;
      endAt: string | null;
      deliveryCount: number | null;
      conversionCount: number | null;
      performanceTracked: boolean;
    }>;
    campaignTrackingNote: string;
  };
  operations: {
    housekeeping: {
      tasks: number;
      completed: number;
      open: number;
      completionRate: number | null;
      averageCompletionHours: number | null;
      statuses: Record<string, number>;
    };
    maintenance: {
      tasks: number;
      completed: number;
      open: number;
      completionRate: number | null;
      averageCompletionHours: number | null;
      statuses: Record<string, number>;
    };
    staffPerformanceAvailable: boolean;
    staffPerformance: Array<{
      staffId: string;
      staffName: string;
      tasks: number;
      completed: number;
      completionRate: number | null;
    }>;
    serviceRequestTrends: Array<{
      date: string;
      requestType: string;
      requests: number;
      statuses: Record<string, number>;
    }>;
  };
  channels: {
    bookingSources: SourceRow[];
    otaIntake: Array<{
      channel: string;
      code: string;
      reservations: number;
      byCurrency: Record<string, number>;
      statuses: Record<string, number>;
    }>;
    commissionByChannel: Array<{
      channel: string;
      currency: string;
      commission: number;
      statuses: Record<string, number>;
    }>;
    note: string;
  };
};

type Filters = { from: string; to: string; roomTypeId: string; channel: string };
type ChartRange = "daily" | "weekly" | "monthly";
type OccupancyRange = "daily" | "monthly";
type OccupancyPoint = { period: string; occupancyRate: number | null };

function localDate(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function money(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined) return "Not available";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? "Not available" : `${value.toFixed(1)}%`;
}

function countLabel(value: number | null | undefined, suffix = ""): string {
  return value === null || value === undefined ? "Not available" : `${value.toFixed(1)}${suffix}`;
}

function RevenueChart({ rows, currency }: { rows: RevenuePoint[]; currency: string }) {
  const chartWidth = 760;
  const chartHeight = 220;
  const padding = { top: 12, right: 18, bottom: 32, left: 48 };
  const plotWidth = chartWidth - padding.left - padding.right;
  const plotHeight = chartHeight - padding.top - padding.bottom;
  const series = [
    { key: "grossBookingValue", label: "Gross booking value", color: "#486f59" },
    { key: "collectedPayments", label: "Collected payments", color: "#2986a1" },
    { key: "recognizedRevenue", label: "Recognized revenue", color: "#a77a35" },
    { key: "refunds", label: "Refunds", color: "#b84d4d" },
    { key: "channelCommissions", label: "Channel commissions", color: "#8a65a7" },
  ] as const;
  const maxValue = Math.max(1, ...rows.flatMap((row) => series.map(({ key }) => row[key])));
  const x = (index: number) =>
    padding.left + (rows.length <= 1 ? plotWidth / 2 : (index / (rows.length - 1)) * plotWidth);
  const y = (value: number) => padding.top + plotHeight - (value / maxValue) * plotHeight;
  const step = Math.max(1, Math.ceil(rows.length / 6));

  return (
    <div className="report-chart-wrap">
      <svg
        className="report-chart"
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        role="img"
        aria-label={`Revenue metrics in ${currency}`}
      >
        {[0, 1, 2, 3].map((line) => {
          const lineY = padding.top + (plotHeight / 3) * line;
          return (
            <g key={line}>
              <line
                x1={padding.left}
                x2={chartWidth - padding.right}
                y1={lineY}
                y2={lineY}
                className="report-grid-line"
              />
              <text x={padding.left - 7} y={lineY + 4} textAnchor="end" className="report-axis">
                {money((maxValue * (3 - line)) / 3, currency)}
              </text>
            </g>
          );
        })}
        {series.map(({ key, color, label }) => (
          <polyline
            key={key}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            aria-label={label}
            points={rows.map((row, index) => `${x(index)},${y(row[key])}`).join(" ")}
          />
        ))}
        {rows
          .filter((_, index) => index % step === 0 || index === rows.length - 1)
          .map((row) => {
            const index = rows.indexOf(row);
            return (
              <text
                key={row.date ?? row.period}
                x={x(index)}
                y={chartHeight - 8}
                textAnchor="middle"
                className="report-axis"
              >
                {(row.date ?? row.period ?? "").slice(5)}
              </text>
            );
          })}
      </svg>
      <div className="report-legend">
        {series.map((item) => (
          <span key={item.key}>
            <i style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function OccupancyChart({ rows }: { rows: OccupancyPoint[] }) {
  const maxRate = Math.max(100, ...rows.map((row) => row.occupancyRate ?? 0));
  return (
    <div className="report-occupancy-chart" role="img" aria-label="Occupancy rates">
      {rows.map((row) => (
        <div className="report-occupancy-bar" key={row.period}>
          <strong>{percent(row.occupancyRate)}</strong>
          <span>
            <i style={{ height: `${((row.occupancyRate ?? 0) / maxRate) * 100}%` }} />
          </span>
          <small>{row.period}</small>
        </div>
      ))}
      {!rows.length && <p className="ops-muted">No inventory records in this period.</p>}
    </div>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="ops-metric">
      <div className="ops-metric-top">
        <span>{label}</span>
        <b>▥</b>
      </div>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

export default function ReportsDashboard({
  api,
  canFinance,
  canViewStaff,
  resortName,
  refreshToken,
}: {
  api: Api;
  canFinance: boolean;
  canViewStaff: boolean;
  resortName: string;
  refreshToken: number;
}) {
  const [draft, setDraft] = useState<Filters>(() => ({
    from: localDate(-29),
    to: localDate(),
    roomTypeId: "",
    channel: "",
  }));
  const [filters, setFilters] = useState<Filters>(draft);
  const [chartRange, setChartRange] = useState<ChartRange>("daily");
  const [occupancyRange, setOccupancyRange] = useState<OccupancyRange>("monthly");
  const [report, setReport] = useState<ReportsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState("");
  const [error, setError] = useState("");

  const query = useMemo(() => {
    const params = new URLSearchParams({ from: filters.from, to: filters.to });
    if (filters.roomTypeId) params.set("roomTypeId", filters.roomTypeId);
    if (filters.channel) params.set("channel", filters.channel);
    return params.toString();
  }, [filters]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setReport(await api<ReportsData>(`/reports?${query}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load reports");
    } finally {
      setLoading(false);
    }
  }, [api, query]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  async function exportReport(format: "csv" | "xlsx" | "pdf") {
    setExporting(format);
    setError("");
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1/reports/export?${query}&format=${format}`,
        { credentials: "include" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `Export failed (${response.status})`);
      }
      const file = await response.blob();
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download =
        response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ??
        `resort-report.${format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not export report");
    } finally {
      setExporting("");
    }
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters(draft);
  }

  const revenueRows = report?.financial?.[chartRange] ?? [];
  const roomTypeFilter = filters.roomTypeId;
  const hasInventoryGaps =
    report !== null && report.occupancy.daily.some((row) => !row.inventoryTracked);
  const occupancyRows: OccupancyPoint[] =
    occupancyRange === "daily"
      ? (report?.occupancy.daily ?? []).map((row) => ({
          period: row.date.slice(5),
          occupancyRate: row.occupancyRate,
        }))
      : (report?.occupancy.monthly ?? []).map((row) => ({
          period: row.month,
          occupancyRate: row.occupancyRate,
        }));

  return (
    <section className="report-dashboard" aria-label="Business intelligence reports">
      <form className="report-filters ops-card" onSubmit={applyFilters}>
        <label>
          From
          <input
            type="date"
            value={draft.from}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
            required
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
            required
          />
        </label>
        <label>
          Resort
          <input value={report?.resort.name ?? resortName} readOnly aria-readonly="true" />
        </label>
        <label>
          Room category
          <select
            value={draft.roomTypeId}
            onChange={(event) => setDraft({ ...draft, roomTypeId: event.target.value })}
          >
            <option value="">All categories</option>
            {report?.options.roomTypes.map((roomType) => (
              <option value={roomType.id} key={roomType.id}>
                {roomType.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Booking channel
          <select
            value={draft.channel}
            onChange={(event) => setDraft({ ...draft, channel: event.target.value })}
          >
            <option value="">All channels</option>
            {report?.options.channels.map((channel) => (
              <option value={channel.value} key={`${channel.type}-${channel.value}`}>
                {channel.label}
              </option>
            ))}
          </select>
        </label>
        <div className="report-filter-actions">
          <button className="ops-button" type="submit" disabled={loading}>
            Apply filters
          </button>
          <button className="ops-button quiet" type="button" onClick={() => void load()}>
            Refresh
          </button>
        </div>
        <p className="report-filter-note">
          Resort scope is enforced by your authenticated staff session; cross-resort data is never
          included.
          {draft.channel &&
            " The booking-channel filter applies to channel-attributed bookings and transactions; operations and campaign records use their own source data."}
        </p>
      </form>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {loading && !report && <div className="ops-card ops-empty">Loading live reports…</div>}

      {report && (
        <>
          <div className="report-export-bar">
            <span>
              Live source data · {report.filters.from} to {report.filters.to} ·{" "}
              {report.resort.timezone}
            </span>
            <div>
              {(["xlsx", "csv", "pdf"] as const).map((format) => (
                <button
                  className="ops-button quiet"
                  key={format}
                  type="button"
                  disabled={Boolean(exporting)}
                  onClick={() => void exportReport(format)}
                >
                  {exporting === format ? "Preparing…" : `Export ${format.toUpperCase()}`}
                </button>
              ))}
            </div>
          </div>

          {canFinance && report.financial ? (
            <>
              <div className="ops-metric-grid report-metrics">
                <Metric
                  label="Gross booking value"
                  value={money(report.financial.totals.grossBookingValue, report.resort.currency)}
                  detail="Bookings created in the selected period"
                />
                <Metric
                  label="Collected payments"
                  value={money(report.financial.totals.collectedPayments, report.resort.currency)}
                  detail="Successful payments by paid date"
                />
                <Metric
                  label="Outstanding balances"
                  value={money(report.financial.totals.outstandingBalances, report.resort.currency)}
                  detail="Current balance on in-period bookings"
                />
                <Metric
                  label="Refunds"
                  value={money(report.financial.totals.refunds, report.resort.currency)}
                  detail="Successful refunds by processed date"
                />
                <Metric
                  label="Channel commissions"
                  value={money(report.financial.totals.channelCommissions, report.resort.currency)}
                  detail="Recorded OTA commission rows"
                />
                <Metric
                  label="Recognized lodging revenue"
                  value={money(report.financial.totals.recognizedRevenue, report.resort.currency)}
                  detail="Checked-out stays, taxes excluded"
                />
                <Metric
                  label="Net revenue"
                  value={money(report.financial.totals.netRevenue, report.resort.currency)}
                  detail="Recognized lodging less refunds and commissions"
                />
              </div>

              <article className="ops-card">
                <div className="ops-card-heading">
                  <div>
                    <p className="ops-kicker">FINANCIAL PERFORMANCE</p>
                    <h2>Revenue and collections</h2>
                    <p>
                      Gross booking value, collections, recognized room revenue, refunds, and
                      recorded channel commissions use distinct date bases.
                    </p>
                  </div>
                  <select
                    aria-label="Revenue chart interval"
                    value={chartRange}
                    onChange={(event) => setChartRange(event.target.value as ChartRange)}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>
                <RevenueChart rows={revenueRows} currency={report.resort.currency} />
                <div className="ops-table-wrap report-revenue-table">
                  <table className="ops-table">
                    <thead>
                      <tr>
                        <th>
                          {chartRange === "daily"
                            ? "Date"
                            : chartRange === "weekly"
                              ? "Week starting"
                              : "Month"}
                        </th>
                        <th>Gross booking value</th>
                        <th>Collected</th>
                        <th>Refunds</th>
                        <th>Commissions</th>
                        <th>Recognized lodging</th>
                      </tr>
                    </thead>
                    <tbody>
                      {revenueRows.map((row) => (
                        <tr key={row.date ?? row.period}>
                          <td>{row.date ?? row.period}</td>
                          <td>{money(row.grossBookingValue, report.resort.currency)}</td>
                          <td>{money(row.collectedPayments, report.resort.currency)}</td>
                          <td>{money(row.refunds, report.resort.currency)}</td>
                          <td>{money(row.channelCommissions, report.resort.currency)}</td>
                          <td>{money(row.recognizedRevenue, report.resort.currency)}</td>
                        </tr>
                      ))}
                      {!revenueRows.length && (
                        <tr>
                          <td colSpan={6} className="ops-empty">
                            No revenue records for this period.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="ops-table-wrap">
                  <table className="ops-table">
                    <thead>
                      <tr>
                        <th>Currency</th>
                        <th>Gross booking value</th>
                        <th>Collected</th>
                        <th>Outstanding</th>
                        <th>Refunds</th>
                        <th>Commissions</th>
                        <th>Recognized</th>
                        <th>Net revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.financial.byCurrency.map((row) => (
                        <tr key={row.currency}>
                          <td>{row.currency}</td>
                          <td>{money(row.grossBookingValue, row.currency)}</td>
                          <td>{money(row.collectedPayments, row.currency)}</td>
                          <td>{money(row.outstandingBalances, row.currency)}</td>
                          <td>{money(row.refunds, row.currency)}</td>
                          <td>{money(row.channelCommissions, row.currency)}</td>
                          <td>{money(row.recognizedRevenue, row.currency)}</td>
                          <td>{money(row.netRevenue, row.currency)}</td>
                        </tr>
                      ))}
                      {!report.financial.byCurrency.length && (
                        <tr>
                          <td colSpan={8} className="ops-empty">
                            No financial transactions for this period.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </article>
            </>
          ) : (
            <article className="ops-card">
              <p className="ops-kicker">FINANCIAL REPORTS</p>
              <h2>Financial permission required</h2>
              <p className="ops-muted">
                Your account can view operational reports but does not have reports.finance
                permission. Financial values are not returned by the API.
              </p>
            </article>
          )}

          <div className="report-two-column">
            <article className="ops-card">
              <div className="ops-card-heading">
                <div>
                  <p className="ops-kicker">OCCUPANCY</p>
                  <h2>Seasonal and monthly performance</h2>
                  <p>{report.definitions.seasonalOccupancy}</p>
                </div>
                <select
                  aria-label="Occupancy chart interval"
                  value={occupancyRange}
                  onChange={(event) => setOccupancyRange(event.target.value as OccupancyRange)}
                >
                  <option value="daily">Daily</option>
                  <option value="monthly">Monthly / seasonal</option>
                </select>
              </div>
              <OccupancyChart rows={occupancyRows} />
              {hasInventoryGaps && (
                <p className="report-warning">
                  Some dates have no inventory snapshot; those dates are shown as untracked, not
                  zero occupancy.
                </p>
              )}
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    {occupancyRange === "daily" ? (
                      <tr>
                        <th>Date</th>
                        <th>Sold rooms</th>
                        <th>Available</th>
                        <th>Blocked</th>
                        <th>Occupancy</th>
                      </tr>
                    ) : (
                      <tr>
                        <th>Month</th>
                        <th>Sold room-nights</th>
                        <th>Available</th>
                        <th>Blocked</th>
                        <th>Occupancy</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {occupancyRange === "daily"
                      ? report.occupancy.daily.map((row) => (
                          <tr key={row.date}>
                            <td>{row.date}</td>
                            <td>{row.soldRooms.toLocaleString()}</td>
                            <td>{row.availableRooms.toLocaleString()}</td>
                            <td>{row.blockedRooms.toLocaleString()}</td>
                            <td>{percent(row.occupancyRate)}</td>
                          </tr>
                        ))
                      : report.occupancy.monthly.map((row) => (
                          <tr key={row.month}>
                            <td>{row.month}</td>
                            <td>{row.soldRoomNights.toLocaleString()}</td>
                            <td>{row.availableRoomNights.toLocaleString()}</td>
                            <td>{row.blockedRoomNights.toLocaleString()}</td>
                            <td>{percent(row.occupancyRate)}</td>
                          </tr>
                        ))}
                    {occupancyRows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="ops-empty">
                          No inventory snapshots in this period.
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
                  <p className="ops-kicker">ROOM CATEGORY PERFORMANCE</p>
                  <h2>Category inventory and revenue</h2>
                </div>
              </div>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th>Sold / total nights</th>
                      <th>Available</th>
                      <th>Blocked</th>
                      <th>Occupancy</th>
                      {canFinance && <th>Recognized revenue</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {report.occupancy.roomCategories.map((row) => (
                      <tr key={row.roomTypeId}>
                        <td>{row.roomTypeName}</td>
                        <td>
                          {row.soldRoomNights.toLocaleString()} /{" "}
                          {row.totalRoomNights.toLocaleString()}
                        </td>
                        <td>{row.availableRoomNights.toLocaleString()}</td>
                        <td>{row.blockedRoomNights.toLocaleString()}</td>
                        <td>{percent(row.occupancyRate)}</td>
                        {canFinance && <td>{money(row.recognizedRevenue, row.currency)}</td>}
                      </tr>
                    ))}
                    {!report.occupancy.roomCategories.length && (
                      <tr>
                        <td colSpan={canFinance ? 6 : 5} className="ops-empty">
                          No active room categories are configured.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </div>

          <div className="ops-metric-grid report-metrics">
            <Metric
              label="Reservations created"
              value={String(report.bookings.total)}
              detail="All booking statuses"
            />
            <Metric
              label="Direct bookings"
              value={String(report.bookings.direct)}
              detail="Non-cancelled direct bookings"
            />
            <Metric
              label="OTA bookings"
              value={String(report.bookings.ota)}
              detail="Non-cancelled OTA-tagged bookings"
            />
            <Metric
              label="Cancellation share"
              value={percent(report.bookings.cancellationRate)}
              detail="Current status of in-period booking cohort"
            />
            <Metric
              label="Average lead time"
              value={countLabel(report.bookings.averageLeadTimeDays, " days")}
              detail="Check-in minus booking creation"
            />
            <Metric
              label="Average length of stay"
              value={countLabel(report.bookings.averageLengthOfStayNights, " nights")}
              detail="Average per active reservation"
            />
            {canFinance && (
              <Metric
                label="Average booking value"
                value={money(report.bookings.averageBookingValue, report.resort.currency)}
                detail="Active bookings created in period"
              />
            )}
          </div>

          <div className="report-two-column">
            <article className="ops-card">
              <p className="ops-kicker">BOOKING SOURCES</p>
              <h2>Direct and channel mix</h2>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Bookings</th>
                      {canFinance && <th>Gross booking value</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {report.bookings.sourceBreakdown.map((row) => (
                      <tr key={row.source}>
                        <td>{row.label}</td>
                        <td>{row.bookings}</td>
                        {canFinance && <td>{money(row.grossBookingValue, row.currency)}</td>}
                      </tr>
                    ))}
                    {!report.bookings.sourceBreakdown.length && (
                      <tr>
                        <td colSpan={canFinance ? 3 : 2} className="ops-empty">
                          No bookings for this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="report-warning">{report.bookings.conversion.bookingConversionNote}</p>
            </article>

            <article className="ops-card">
              <p className="ops-kicker">CHANNEL PERFORMANCE</p>
              <h2>OTA reservation intake</h2>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Channel</th>
                      <th>Received</th>
                      <th>Status counts</th>
                      {canFinance && <th>Received value</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {report.channels.otaIntake.map((row) => (
                      <tr key={row.code}>
                        <td>{row.channel}</td>
                        <td>{row.reservations}</td>
                        <td>
                          {Object.entries(row.statuses)
                            .map(([status, count]) => `${status}: ${count}`)
                            .join(", ")}
                        </td>
                        {canFinance && (
                          <td>
                            {Object.entries(row.byCurrency)
                              .map(([currency, amount]) => money(amount, currency))
                              .join(", ") || "—"}
                          </td>
                        )}
                      </tr>
                    ))}
                    {!report.channels.otaIntake.length && (
                      <tr>
                        <td colSpan={canFinance ? 4 : 3} className="ops-empty">
                          {roomTypeFilter
                            ? "OTA reservation records are not linked to room categories."
                            : "No OTA reservation records received in this period."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="report-warning">{report.channels.note}</p>
              {canFinance && report.channels.commissionByChannel.length > 0 && (
                <>
                  <h3 className="report-subheading">Recorded channel commissions</h3>
                  <div className="ops-table-wrap">
                    <table className="ops-table">
                      <thead>
                        <tr>
                          <th>Channel</th>
                          <th>Commission</th>
                          <th>Status counts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.channels.commissionByChannel.map((row) => (
                          <tr key={`${row.channel}-${row.currency}`}>
                            <td>{row.channel}</td>
                            <td>{money(row.commission, row.currency)}</td>
                            <td>
                              {Object.entries(row.statuses)
                                .map(([status, count]) => `${status}: ${count}`)
                                .join(", ")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </article>
          </div>

          <div className="report-two-column">
            <article className="ops-card">
              <p className="ops-kicker">MARKETING</p>
              <h2>Enquiries and guest segments</h2>
              <div className="report-mini-metrics">
                <div>
                  <span>Guest-linked enquiry conversion</span>
                  <strong>{percent(report.marketing.enquiryConversion.rate)}</strong>
                  <small>
                    {report.marketing.enquiryConversion.convertedGuests} converted of{" "}
                    {report.marketing.enquiryConversion.guestLinkedEnquiries} linked guests
                  </small>
                </div>
                <div>
                  <span>Repeat guest rate</span>
                  <strong>{percent(report.marketing.repeatGuestRate)}</strong>
                  <small>
                    {report.marketing.repeatGuestCount} of {report.marketing.bookedGuestCount}{" "}
                    guests have earlier non-cancelled bookings
                  </small>
                </div>
              </div>
              <p className="ops-muted">{report.marketing.enquiryConversion.attributionNote}</p>
              {roomTypeFilter && (
                <p className="report-warning">
                  Guest acquisition and segmentation are guest-profile cohorts; they are not
                  attributable to a room category.
                </p>
              )}
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Guest acquisition source</th>
                      <th>Guests</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.marketing.guestAcquisitionSource.map((row) => (
                      <tr key={row.source}>
                        <td>{row.source}</td>
                        <td>{row.guests}</td>
                      </tr>
                    ))}
                    {!report.marketing.guestAcquisitionSource.length && (
                      <tr>
                        <td colSpan={2} className="ops-empty">
                          No guest acquisition source records for this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <h3 className="report-subheading">Guest segments</h3>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Segment</th>
                      <th>Guests</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.marketing.guestSegments.map((row) => (
                      <tr key={row.segment}>
                        <td>{row.segment}</td>
                        <td>{row.guests}</td>
                      </tr>
                    ))}
                    {!report.marketing.guestSegments.length && (
                      <tr>
                        <td colSpan={2} className="ops-empty">
                          No guest profiles created in this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>

            <article className="ops-card">
              <p className="ops-kicker">CAMPAIGNS</p>
              <h2>Campaign status</h2>
              <p className="report-warning">{report.marketing.campaignTrackingNote}</p>
              {roomTypeFilter && (
                <p className="ops-muted">
                  Campaign records are not linked to room categories and are shown without that
                  filter.
                </p>
              )}
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Channel</th>
                      <th>Status</th>
                      <th>Delivery / conversion</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.marketing.campaigns.map((campaign) => (
                      <tr key={`${campaign.name}-${campaign.channel}`}>
                        <td>{campaign.name}</td>
                        <td>{campaign.channel}</td>
                        <td>{campaign.status}</td>
                        <td>Not tracked</td>
                      </tr>
                    ))}
                    {!report.marketing.campaigns.length && (
                      <tr>
                        <td colSpan={4} className="ops-empty">
                          No campaigns created in this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="ops-muted">
                Website-session booking conversion is not available because funnel events are not
                collected.
              </p>
            </article>
          </div>

          <div className="ops-metric-grid report-metrics">
            <Metric
              label="Housekeeping tasks"
              value={String(report.operations.housekeeping.tasks)}
              detail={`${report.operations.housekeeping.completed} completed · ${percent(report.operations.housekeeping.completionRate)}`}
            />
            <Metric
              label="Housekeeping completion time"
              value={countLabel(report.operations.housekeeping.averageCompletionHours, " hrs")}
              detail="Average started-to-completed duration"
            />
            <Metric
              label="Maintenance requests"
              value={String(report.operations.maintenance.tasks)}
              detail={`${report.operations.maintenance.open} currently open`}
            />
            <Metric
              label="Maintenance completion"
              value={percent(report.operations.maintenance.completionRate)}
              detail={`${report.operations.maintenance.completed} terminal tasks`}
            />
          </div>

          <div className="report-two-column">
            <article className="ops-card">
              <p className="ops-kicker">STAFF TASK COMPLETION</p>
              <h2>Assigned task performance</h2>
              {!canViewStaff ? (
                <p className="ops-muted">Staff-level details require staff.read permission.</p>
              ) : report.operations.staffPerformance.length ? (
                <div className="ops-table-wrap">
                  <table className="ops-table">
                    <thead>
                      <tr>
                        <th>Staff member</th>
                        <th>Tasks</th>
                        <th>Completed</th>
                        <th>Completion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.operations.staffPerformance.map((row) => (
                        <tr key={row.staffId}>
                          <td>{row.staffName || "Staff member"}</td>
                          <td>{row.tasks}</td>
                          <td>{row.completed}</td>
                          <td>{percent(row.completionRate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="ops-muted">No assigned staff tasks in this period.</p>
              )}
            </article>

            <article className="ops-card">
              <p className="ops-kicker">SERVICE REQUESTS</p>
              <h2>Guest service request trends</h2>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Request type</th>
                      <th>Requests</th>
                      <th>Statuses</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.operations.serviceRequestTrends.map((row) => (
                      <tr key={`${row.date}-${row.requestType}`}>
                        <td>{row.date}</td>
                        <td>{row.requestType}</td>
                        <td>{row.requests}</td>
                        <td>
                          {Object.entries(row.statuses)
                            .map(([status, count]) => `${status}: ${count}`)
                            .join(", ")}
                        </td>
                      </tr>
                    ))}
                    {!report.operations.serviceRequestTrends.length && (
                      <tr>
                        <td colSpan={4} className="ops-empty">
                          No service requests in this period.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        </>
      )}
    </section>
  );
}
