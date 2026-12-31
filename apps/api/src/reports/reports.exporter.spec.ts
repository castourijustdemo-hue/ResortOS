import ExcelJS from "exceljs";
import { ReportsExporter } from "./reports.exporter";
import type { ReportsService } from "./reports.service";

type ReportData = Awaited<ReturnType<ReportsService["build"]>>;

const emptyReport = {
  resort: {
    id: "resort-a",
    name: "Test Resort",
    currency: "USD",
    timezone: "UTC",
  },
  filters: { from: "2026-06-01", to: "2026-06-30", roomTypeId: null, channel: null },
  options: { roomTypes: [], channels: [] },
  definitions: {
    grossBookingValue: "Booking creation",
    collectedPayments: "Paid timestamp",
    refunds: "Processed timestamp",
    channelCommissions: "Recorded OTA commissions",
    recognizedRevenue: "Checked-out lodging subtotal",
    netRevenue: "Recognized less refunds and commissions",
    outstandingBalances: "Current booking balances",
    occupancy: "Persisted room inventory",
    seasonalOccupancy: "Calendar-month view",
  },
  financial: null,
  occupancy: { daily: [], monthly: [], roomCategories: [] },
  bookings: {
    total: 0,
    active: 0,
    cancelled: 0,
    direct: 0,
    ota: 0,
    cancellationRate: null,
    averageLeadTimeDays: null,
    averageLengthOfStayNights: null,
    averageBookingValue: null,
    currency: "USD",
    sourceBreakdown: [],
    conversion: {
      websiteSessionsTracked: false,
      bookingConversionRate: null,
      bookingConversionNote: "Session tracking unavailable",
    },
  },
  marketing: {
    enquiryConversion: {
      enquiries: 0,
      guestLinkedEnquiries: 0,
      convertedGuests: 0,
      rate: null,
      attributionNote: "Guest-linked records only",
    },
    guestAcquisitionSource: [],
    repeatGuestRate: null,
    repeatGuestCount: 0,
    bookedGuestCount: 0,
    guestSegments: [],
    campaigns: [],
    campaignTrackingNote: "Campaign tracking unavailable",
  },
  operations: {
    housekeeping: {
      tasks: 0,
      completed: 0,
      open: 0,
      completionRate: null,
      averageCompletionHours: null,
      statuses: {},
    },
    maintenance: {
      tasks: 0,
      completed: 0,
      open: 0,
      completionRate: null,
      averageCompletionHours: null,
      statuses: {},
    },
    staffPerformanceAvailable: false,
    staffPerformance: [],
    serviceRequestTrends: [],
  },
  channels: {
    bookingSources: [],
    otaIntake: [],
    commissionByChannel: [],
    note: "OTA intake is separate",
  },
} satisfies ReportData;

describe("ReportsExporter", () => {
  const exporter = new ReportsExporter();

  it("creates CSV with formula-safe text and report definitions", async () => {
    const report = {
      ...emptyReport,
      resort: { ...emptyReport.resort, name: "=1+1" },
    } satisfies ReportData;
    const file = await exporter.create(report, "csv");
    const csv = file.body.toString("utf8");

    expect(file.contentType).toBe("text/csv; charset=utf-8");
    expect(file.extension).toBe("csv");
    expect(csv).toContain('"\'=1+1"');
    expect(csv).toContain('"Occupancy Daily"');
    expect(csv).toContain('"Recognized revenue"');
  });

  it("creates valid Excel and PDF documents", async () => {
    const excelFile = await exporter.create(emptyReport, "xlsx");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      Buffer.from(excelFile.body) as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const pdfFile = await exporter.create(emptyReport, "pdf");

    expect(excelFile.contentType).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(workbook.getWorksheet("Occupancy Daily")).toBeDefined();
    expect(workbook.getWorksheet("Booking Metrics")).toBeDefined();
    expect(pdfFile.contentType).toBe("application/pdf");
    expect(pdfFile.body.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });
});
