import { Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { ReportsService } from "./reports.service";

type ReportData = Awaited<ReturnType<ReportsService["build"]>>;
type ExportCell = string | number | boolean | null;
type ExportTable = {
  name: string;
  columns: string[];
  rows: ExportCell[][];
};

export type ReportFile = {
  body: Buffer;
  contentType: string;
  extension: "csv" | "xlsx" | "pdf";
};

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function csvCell(value: ExportCell): string {
  let output = value === null ? "" : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(output)) output = `'${output}`;
  return `"${output.replaceAll('"', '""')}"`;
}

function tablesFor(report: ReportData): ExportTable[] {
  const summaryRows: ExportCell[][] = [
    ["Property", report.resort.name],
    ["Reporting period", `${report.filters.from} to ${report.filters.to}`],
    ["Currency", report.resort.currency],
    ["Time zone", report.resort.timezone],
    ["Financial definition: gross booking value", report.definitions.grossBookingValue],
    ["Financial definition: collected payments", report.definitions.collectedPayments],
    ["Financial definition: refunds", report.definitions.refunds],
    ["Financial definition: channel commissions", report.definitions.channelCommissions],
    ["Financial definition: recognized revenue", report.definitions.recognizedRevenue],
    ["Financial definition: net revenue", report.definitions.netRevenue],
    ["Occupancy definition", report.definitions.occupancy],
    ["Seasonal occupancy", report.definitions.seasonalOccupancy],
  ];

  if (report.financial) {
    for (const [label, value] of Object.entries(report.financial.totals)) {
      summaryRows.push([label, value]);
    }
    for (const currency of report.financial.byCurrency) {
      summaryRows.push([`Financial totals (${currency.currency})`, JSON.stringify(currency)]);
    }
  }

  const tables: ExportTable[] = [
    { name: "Summary", columns: ["Metric", "Value"], rows: summaryRows },
    {
      name: "Occupancy Daily",
      columns: [
        "Date",
        "Total rooms",
        "Sold rooms",
        "Available rooms",
        "Blocked rooms",
        "Occupancy %",
        "Inventory tracked",
      ],
      rows: report.occupancy.daily.map((row) => [
        row.date,
        row.totalRooms,
        row.soldRooms,
        row.availableRooms,
        row.blockedRooms,
        row.occupancyRate,
        row.inventoryTracked,
      ]),
    },
    {
      name: "Booking Metrics",
      columns: ["Metric", "Value", "Currency"],
      rows: [
        ["Reservations created", report.bookings.total, ""],
        ["Active reservations", report.bookings.active, ""],
        ["Cancelled or no-show reservations", report.bookings.cancelled, ""],
        ["Direct bookings", report.bookings.direct, ""],
        ["OTA bookings", report.bookings.ota, ""],
        ["Cancellation share %", report.bookings.cancellationRate, ""],
        ["Average lead time days", report.bookings.averageLeadTimeDays, ""],
        ["Average length of stay nights", report.bookings.averageLengthOfStayNights, ""],
        ["Average booking value", report.bookings.averageBookingValue, report.bookings.currency],
        ["Booking conversion rate", report.bookings.conversion.bookingConversionRate, ""],
      ],
    },
    {
      name: "Occupancy Monthly",
      columns: [
        "Month",
        "Total room-nights",
        "Sold room-nights",
        "Available room-nights",
        "Blocked room-nights",
        "Occupancy %",
      ],
      rows: report.occupancy.monthly.map((row) => [
        row.month,
        row.totalRoomNights,
        row.soldRoomNights,
        row.availableRoomNights,
        row.blockedRoomNights,
        row.occupancyRate,
      ]),
    },
    {
      name: "Room Categories",
      columns: [
        "Room category",
        "Total room-nights",
        "Sold room-nights",
        "Available room-nights",
        "Blocked room-nights",
        "Occupancy %",
        "Recognized revenue",
        "Currency",
        "Inventory tracked",
      ],
      rows: report.occupancy.roomCategories.map((row) => [
        row.roomTypeName,
        row.totalRoomNights,
        row.soldRoomNights,
        row.availableRoomNights,
        row.blockedRoomNights,
        row.occupancyRate,
        row.recognizedRevenue,
        row.currency,
        row.inventoryTracked,
      ]),
    },
    {
      name: "Booking Sources",
      columns: ["Source", "Bookings", "Gross booking value", "Currency"],
      rows: report.bookings.sourceBreakdown.map((row) => [
        row.label,
        row.bookings,
        row.grossBookingValue,
        row.currency,
      ]),
    },
    {
      name: "OTA Intake",
      columns: ["Channel", "Code", "Received reservations", "Status counts", "Value by currency"],
      rows: report.channels.otaIntake.map((row) => [
        row.channel,
        row.code,
        row.reservations,
        JSON.stringify(row.statuses),
        JSON.stringify(row.byCurrency),
      ]),
    },
    {
      name: "Housekeeping",
      columns: ["Metric", "Value"],
      rows: [
        ["Tasks created", report.operations.housekeeping.tasks],
        ["Completed", report.operations.housekeeping.completed],
        ["Open", report.operations.housekeeping.open],
        ["Completion rate %", report.operations.housekeeping.completionRate],
        ["Average completion hours", report.operations.housekeeping.averageCompletionHours],
      ],
    },
    {
      name: "Staff Performance",
      columns: ["Staff member", "Tasks", "Completed", "Completion rate %"],
      rows: report.operations.staffPerformance.map((row) => [
        row.staffName,
        row.tasks,
        row.completed,
        row.completionRate,
      ]),
    },
    {
      name: "Maintenance",
      columns: ["Metric", "Value"],
      rows: [
        ["Tasks created", report.operations.maintenance.tasks],
        ["Completed", report.operations.maintenance.completed],
        ["Open", report.operations.maintenance.open],
        ["Completion rate %", report.operations.maintenance.completionRate],
        ["Average completion hours", report.operations.maintenance.averageCompletionHours],
      ],
    },
    {
      name: "Service Requests",
      columns: ["Date", "Request type", "Requests", "Status counts"],
      rows: report.operations.serviceRequestTrends.map((row) => [
        row.date,
        row.requestType,
        row.requests,
        JSON.stringify(row.statuses),
      ]),
    },
    {
      name: "Guest Acquisition",
      columns: ["Source", "Guests"],
      rows: report.marketing.guestAcquisitionSource.map((row) => [row.source, row.guests]),
    },
    {
      name: "Guest Segments",
      columns: ["Segment", "Guests"],
      rows: report.marketing.guestSegments.map((row) => [row.segment, row.guests]),
    },
    {
      name: "Marketing Metrics",
      columns: ["Metric", "Value"],
      rows: [
        ["Enquiries", report.marketing.enquiryConversion.enquiries],
        ["Guest-linked enquiries", report.marketing.enquiryConversion.guestLinkedEnquiries],
        ["Converted guests", report.marketing.enquiryConversion.convertedGuests],
        ["Enquiry conversion %", report.marketing.enquiryConversion.rate],
        ["Repeat guest rate %", report.marketing.repeatGuestRate],
        ["Repeat guests", report.marketing.repeatGuestCount],
        ["Booked guests", report.marketing.bookedGuestCount],
        ["Website session conversion", report.bookings.conversion.bookingConversionRate],
        ["Campaign tracking", report.marketing.campaignTrackingNote],
      ],
    },
    {
      name: "Campaigns",
      columns: ["Campaign", "Channel", "Status", "Delivery tracked", "Conversion tracked"],
      rows: report.marketing.campaigns.map((row) => [
        row.name,
        row.channel,
        row.status,
        row.deliveryCount,
        row.conversionCount,
      ]),
    },
  ];

  if (report.financial) {
    tables.push(
      {
        name: "Revenue Daily",
        columns: [
          "Date",
          "Gross booking value",
          "Collected payments",
          "Refunds",
          "Channel commissions",
          "Recognized revenue",
        ],
        rows: report.financial.daily.map((row) => [
          row.date,
          row.grossBookingValue,
          row.collectedPayments,
          row.refunds,
          row.channelCommissions,
          row.recognizedRevenue,
        ]),
      },
      {
        name: "Revenue Weekly",
        columns: [
          "Week starting",
          "Gross booking value",
          "Collected payments",
          "Refunds",
          "Channel commissions",
          "Recognized revenue",
        ],
        rows: report.financial.weekly.map((row) => [
          row.period,
          row.grossBookingValue,
          row.collectedPayments,
          row.refunds,
          row.channelCommissions,
          row.recognizedRevenue,
        ]),
      },
      {
        name: "Revenue Monthly",
        columns: [
          "Month",
          "Gross booking value",
          "Collected payments",
          "Refunds",
          "Channel commissions",
          "Recognized revenue",
        ],
        rows: report.financial.monthly.map((row) => [
          row.period,
          row.grossBookingValue,
          row.collectedPayments,
          row.refunds,
          row.channelCommissions,
          row.recognizedRevenue,
        ]),
      },
      {
        name: "Channel Commissions",
        columns: ["Channel", "Currency", "Commission", "Statuses"],
        rows: report.financial.commissionByChannel.map((row) => [
          row.channel,
          row.currency,
          row.commission,
          JSON.stringify(row.statuses),
        ]),
      },
      {
        name: "Financial Currencies",
        columns: [
          "Currency",
          "Gross booking value",
          "Collected payments",
          "Outstanding balances",
          "Refunds",
          "Channel commissions",
          "Recognized revenue",
          "Net revenue",
        ],
        rows: report.financial.byCurrency.map((row) => [
          row.currency,
          row.grossBookingValue,
          row.collectedPayments,
          row.outstandingBalances,
          row.refunds,
          row.channelCommissions,
          row.recognizedRevenue,
          row.netRevenue,
        ]),
      },
    );
  }

  return tables;
}

@Injectable()
export class ReportsExporter {
  async create(report: ReportData, format: string): Promise<ReportFile> {
    const tables = tablesFor(report);
    if (format === "csv") {
      const lines = tables.flatMap((table) => [
        csvCell(table.name),
        table.columns.map(csvCell).join(","),
        ...table.rows.map((row) => row.map(csvCell).join(",")),
        "",
      ]);
      return {
        body: Buffer.from(lines.join("\r\n"), "utf8"),
        contentType: "text/csv; charset=utf-8",
        extension: "csv",
      };
    }
    if (format === "xlsx") {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Castouri ResortOS";
      workbook.created = new Date();
      for (const table of tables) {
        const sheet = workbook.addWorksheet(table.name.slice(0, 31));
        sheet.addRow(table.columns);
        for (const row of table.rows) sheet.addRow(row);
        sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
        sheet.getRow(1).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF173A36" },
        };
        sheet.views = [{ state: "frozen", ySplit: 1 }];
        sheet.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: Math.max(1, table.rows.length + 1), column: table.columns.length },
        };
        sheet.columns = table.columns.map((column) => ({
          width: Math.min(Math.max(column.length + 3, 14), 44),
        }));
      }
      return {
        body: Buffer.from(await workbook.xlsx.writeBuffer()),
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        extension: "xlsx",
      };
    }
    if (format === "pdf") {
      return {
        body: await this.createPdf(report, tables),
        contentType: "application/pdf",
        extension: "pdf",
      };
    }
    throw new Error("Unsupported report export format");
  }

  private createPdf(report: ReportData, tables: ExportTable[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const document = new PDFDocument({ size: "A4", margin: 40 });
      const chunks: Buffer[] = [];
      document.on("data", (chunk: Buffer) => chunks.push(chunk));
      document.on("error", reject);
      document.on("end", () => resolve(Buffer.concat(chunks)));

      document.fontSize(20).text("Castouri ResortOS - Reports");
      document.moveDown(0.35);
      document.fontSize(10).text(`Property: ${report.resort.name}`);
      document.text(`Period: ${report.filters.from} to ${report.filters.to}`);
      document.text(`Currency: ${report.resort.currency} | Time zone: ${report.resort.timezone}`);
      document.moveDown();

      for (const table of tables) {
        if (document.y > 700) document.addPage();
        document.fontSize(14).text(table.name, { underline: true });
        document.moveDown(0.35);
        document.fontSize(8);
        for (const row of table.rows) {
          const line = row
            .map((cell, index) => `${table.columns[index] ?? ""}: ${text(cell)}`)
            .join(" | ");
          document.text(line, { width: 510 });
          if (document.y > 740) document.addPage();
        }
        document.moveDown();
      }

      document.end();
    });
  }
}
