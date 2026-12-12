import { Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { DateRange, filterLogsByRange, fileSuffix } from './dtrRange';

/* ── PDF layout: Civil Service Form 48 style (same as web) ───── */
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// Letter portrait = 215.9 x 279.4 mm
const PAGE_MARGIN = 8;
const COPY_WIDTH = 96;
const TABLE_START_Y = 58;

type Cell = string | number;

/**
 * Exact time, not rounded to decimal hours.
 * 283 -> "4 hrs 43 mins", 300 -> "5 hrs", 45 -> "45 mins", 0 -> "0 mins"
 */
function formatDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(m / 60);
  const mins = m % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} ${h === 1 ? 'hr' : 'hrs'}`);
  if (mins || !h) parts.push(`${mins} ${mins === 1 ? 'min' : 'mins'}`);
  return parts.join(' ');
}

// 12-hour clock without AM/PM, because the column already says which it is
function clock(d: Date): string {
  const h = d.getHours() % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function scheduleClock(t?: string | null): string {
  const m = t?.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${Number(m[1]) % 12 || 12}:${m[2]}`;
}

// Same as scheduleClock but with AM/PM, for the CSV: "08:00" -> "8:00 AM", "17:30" -> "5:30 PM".
// The dashboard already sends "05:30 PM", so an existing AM/PM is kept.
export function scheduleClock12(t?: string | null): string {
  const m = t?.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?/);
  if (!m) return '';
  const h = Number(m[1]);
  const period = m[3] ? m[3].toUpperCase() : h < 12 ? 'AM' : 'PM';
  return `${h % 12 || 12}:${m[2]} ${period}`;
}

function groupByMonth(logs: any[]): Map<string, any[]> {
  const map = new Map<string, any[]>();
  for (const log of logs) {
    const d = new Date(log.time_in);
    if (isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(log);
  }
  return map;
}

function buildRows(logs: any[], requiredMinutes: number) {
  const byDay = new Map<number, any[]>();
  for (const log of logs) {
    const day = new Date(log.time_in).getDate();
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push(log);
  }

  const rows: Cell[][] = [];
  let underTotal = 0;
  let workedTotal = 0;

  for (let day = 1; day <= 31; day++) {
    const dayLogs = (byDay.get(day) ?? []).sort(
      (a, b) => new Date(a.time_in).getTime() - new Date(b.time_in).getTime(),
    );

    let amIn = '', amOut = '', pmIn = '', pmOut = '';
    let worked = 0;
    let completed = false;

    for (const log of dayLogs) {
      const toDate = (v?: string | null) => {
        if (!v) return null;
        const d = new Date(v);
        return isNaN(d.getTime()) ? null : d;
      };
      const inD = new Date(log.time_in);
      const outD = toDate(log.time_out);
      const brkOut = toDate(log.break_out);
      const brkIn = toDate(log.break_in);

      if (brkOut || brkIn) {
        // Full shift with a lunch break: maps straight onto the four columns
        if (!amIn) amIn = clock(inD);
        if (brkOut) amOut = clock(brkOut);
        if (brkIn) pmIn = clock(brkIn);
        if (outD) pmOut = clock(outD);
      } else if (inD.getHours() < 12) {
        if (!amIn) amIn = clock(inD);
        if (outD) {
          // A single punch that runs past noon: time out goes in the PM departure
          if (outD.getHours() < 12) amOut = clock(outD);
          else pmOut = clock(outD);
        }
      } else {
        if (!pmIn) pmIn = clock(inD);
        if (outD) pmOut = clock(outD);
      }

      // Fallback when duration_minutes is missing: elapsed time minus the break
      const breakMinutes =
        brkOut && brkIn
          ? Math.max(0, Math.round((brkIn.getTime() - brkOut.getTime()) / 60000))
          : 0;
      worked +=
        log.duration_minutes ??
        (outD
          ? Math.max(0, Math.round((outD.getTime() - inD.getTime()) / 60000) - breakMinutes)
          : 0);
      if (outD) completed = true;
    }

    const under = completed ? Math.max(0, requiredMinutes - worked) : 0;
    underTotal += under;
    workedTotal += worked;

    rows.push([
      day,
      amIn,
      amOut,
      pmIn,
      pmOut,
      under ? Math.floor(under / 60) : '',
      under ? under % 60 : '',
      // Exact time worked that day (blank when nothing was completed)
      worked ? formatDuration(worked) : '',
    ]);
  }

  return { rows, underTotal, workedTotal };
}

function drawCopy(
  doc: jsPDF,
  x: number,
  ctx: {
    name: string;
    /** Empty or missing leaves a blank line to write on (templates) */
    studentNumber?: string;
    company: string;
    /** Course and section, e.g. "CIT · BSIT-4A". Printed beside the student number. */
    scope?: string;
    /** Empty string leaves "For the month of" blank (templates) */
    monthLabel: string;
    year: number;
    official: string;
    rows: Cell[][];
    underTotal: number;
    workedTotal: number;
    /** Blank template: prints no totals, leaves them for handwriting */
    blank?: boolean;
  },
) {
  const w = COPY_WIDTH;
  const mid = x + w / 2;
  const blank = !!ctx.blank;
  doc.setTextColor(0);
  doc.setDrawColor(0);
  doc.setLineWidth(0.2);

  // Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('DAILY TIME RECORD', mid, 14, { align: 'center' });

  // Name on a line
  doc.setFontSize(9);
  if (ctx.name) doc.text(ctx.name, mid, 21.5, { align: 'center', maxWidth: w - 10 });
  doc.line(x + 4, 23, x + w - 4, 23);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('(Name)', mid, 26, { align: 'center' });

  // Student number, with the course / section beside it on the same line
  doc.setFontSize(8);
  doc.text('Student No.', x + 4, 30.8);
  doc.line(x + 22, 31.3, x + w - 4, 31.3);

  let numW = 0;
  if (ctx.studentNumber) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(ctx.studentNumber, x + 23, 30.4);
    numW = doc.getTextWidth(ctx.studentNumber);
    doc.setFont('helvetica', 'normal');
  }

  if (ctx.scope) {
    doc.setFont('helvetica', 'bold');
    let size = 7.5;
    doc.setFontSize(size);
    // Shrink if it would run into the student number
    const room = x + w - 5 - (x + 23 + numW + 3);
    while (size > 5 && doc.getTextWidth(ctx.scope) > room) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    doc.text(ctx.scope, x + w - 5, 30.4, { align: 'right' });
    doc.setFont('helvetica', 'normal');
  }

  // For the month of
  doc.setFontSize(8);
  doc.text('For the month of', x + 4, 37);
  doc.line(x + 27, 37.5, x + w - 4, 37.5);
  if (ctx.monthLabel) {
    doc.setFont('helvetica', 'bold');
    doc.text(`${ctx.monthLabel} ${ctx.year}`, x + 28, 36.6);
  }

  // Company
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('Company', x + 4, 43);
  doc.line(x + 20, 43.5, x + w - 4, 43.5);
  if (ctx.company) {
    doc.setFont('helvetica', 'bold');
    // Shrink long company names so they stay on the line
    let size = 8;
    doc.setFontSize(size);
    while (size > 5 && doc.getTextWidth(ctx.company) > w - 26) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    doc.text(ctx.company, x + 21, 42.6);
  }

  // Official hours
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Official hours for arrival and departure', x + 4, 49);
  doc.text('Regular days', x + 4, 53.5);
  doc.line(x + 22, 54, x + 54, 54);
  doc.text('Saturdays', x + 57, 53.5);
  doc.line(x + 71, 54, x + w - 4, 54);
  if (ctx.official) {
    doc.setFont('helvetica', 'bold');
    doc.text(ctx.official, x + 38, 53.2, { align: 'center' });
    doc.setFont('helvetica', 'normal');
  }

  // Table (column widths add up to COPY_WIDTH = 96 mm)
  autoTable(doc, {
    startY: TABLE_START_Y,
    margin: { left: x, right: PAGE_MARGIN },
    tableWidth: w,
    theme: 'grid',
    head: [
      [
        { content: 'Day', rowSpan: 2 },
        { content: 'A.M.', colSpan: 2 },
        { content: 'P.M.', colSpan: 2 },
        { content: 'Undertime', colSpan: 2 },
        { content: 'Total Time', rowSpan: 2 },
      ],
      ['Time In', 'Time Out', 'Time In', 'Time Out', 'Hours', 'Min.'],
    ],
    body: ctx.rows.map(r => r.map(c => String(c))),
    foot: [
      [
        { content: 'Total', colSpan: 5, styles: { halign: 'left' } },
        blank ? '' : String(Math.floor(ctx.underTotal / 60)),
        blank ? '' : String(ctx.underTotal % 60),
        blank ? '' : formatDuration(ctx.workedTotal),
      ],
    ],
    showFoot: 'lastPage',
    styles: {
      font: 'helvetica',
      fontSize: 7,
      cellPadding: 0.6,
      halign: 'center',
      valign: 'middle',
      textColor: 0,
      lineColor: 0,
      lineWidth: 0.2,
      minCellHeight: 5,
    },
    headStyles: { fillColor: 255, textColor: 0, fontStyle: 'bold', fontSize: 6.5 },
    footStyles: { fillColor: 255, textColor: 0, fontStyle: 'bold' },
    bodyStyles: { fillColor: 255 },
    alternateRowStyles: { fillColor: 255 },
    columnStyles: {
      0: { cellWidth: 9, fontStyle: 'bold' },
      1: { cellWidth: 12.5 },
      2: { cellWidth: 12.5 },
      3: { cellWidth: 12.5 },
      4: { cellWidth: 12.5 },
      5: { cellWidth: 9 },
      6: { cellWidth: 9 },
      7: { cellWidth: 19, fontSize: 6.5 },
    },
  });

  let y: number = ((doc as any).lastAutoTable?.finalY ?? 215) + 5;

  // Total time rendered this month, in exact hours and minutes
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  if (blank) {
    doc.text('Total time rendered:', x, y);
    doc.line(x + 29, y + 0.5, x + 70, y + 0.5);
  } else {
    doc.text(`Total time rendered: ${formatDuration(ctx.workedTotal)}`, x, y);
  }

  // Certification
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  const cert = doc.splitTextToSize(
    'I certify on my honor that the above is a true and correct report of the hours of work performed, record of which was made daily at the time of arrival and departure from office.',
    w - 4,
  );
  doc.text(cert, x + 2, y);
  y += cert.length * 3 + 7;

  // Student signature
  doc.line(x + 20, y, x + w - 4, y);
  doc.text('(Signature)', x + 20 + (w - 24) / 2, y + 3.5, { align: 'center' });

  // Verification (spacing kept tight so the In-Charge line stays on the page)
  y += 9;
  doc.text('Verified as to the prescribed office hours.', x + 2, y);
  y += 8;
  doc.line(x + 20, y, x + w - 4, y);
  doc.text('In-Charge', x + 20 + (w - 24) / 2, y + 3.5, { align: 'center' });
}

/* ── Public API ───────────────────────────────────────────────── */
export type DtrStudent = {
  name: string;
  studentNumber?: string | null;
  /** Plain text or an object like { code, name } */
  course?: unknown;
  /** Plain text or an object like { name } */
  section?: unknown;
  company: string;
  /** "HH:mm" strings from the company schedule */
  scheduleIn?: string | null;
  scheduleOut?: string | null;
  hoursPerDay?: number;
};

// The mobile history API returns duration_hours; buildRows expects
// duration_minutes and falls back to elapsed time when it's missing.
const normalize = (logs: any[]) =>
  logs.map(l => ({
    ...l,
    duration_minutes:
      l.duration_minutes ??
      (l.duration_hours != null ? Math.round(Number(l.duration_hours) * 60) : undefined),
  }));

/** Accepts a plain string or a related object ({ code, name, ... }) and returns text. */
function asText(v: unknown, keys: string[]): string | null {
  if (typeof v === 'string') return v || null;
  if (v && typeof v === 'object') {
    for (const k of keys) {
      const val = (v as Record<string, unknown>)[k];
      if (typeof val === 'string' && val) return val;
    }
  }
  return null;
}

/** "CIT · BSIT-4A", or just one of them, or an empty string. */
function scopeOf(student: DtrStudent): string {
  return [asText(student.course, ['code', 'name']), asText(student.section, ['name'])]
    .filter(Boolean)
    .join(' · ');
}

/* ── delivery: save + open/share ──────────────────────────────── */
async function deliver(fileName: string, data: string, encoding: 'base64' | 'utf8', mime: string) {
  const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${fileName}`;
  await ReactNativeBlobUtil.fs.writeFile(path, data, encoding);

  if (Platform.OS === 'android') {
    // Copy to the public Downloads folder (no storage permission needed on API 29+)
    await ReactNativeBlobUtil.MediaCollection.copyToMediaStore(
      { name: fileName, parentFolder: 'DTR', mimeType: mime },
      'Download',
      path,
    );
    await ReactNativeBlobUtil.android.actionViewIntent(path, mime);
  } else {
    // iOS share sheet: Save to Files, AirDrop, Mail, etc.
    ReactNativeBlobUtil.ios.presentOptionsMenu(path);
  }
}

const csvLine = (r: Cell[]) =>
  r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',');

/* ── PDF ──────────────────────────────────────────────────────── */
export async function exportDtrPdf(
  allLogs: any[],
  student: DtrStudent,
  range?: DateRange | null,
) {
  const logs = normalize(filterLogsByRange(allLogs, range));
  if (!logs.length) throw new Error('No time logs in the selected period.');

  const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'portrait' });

  const tIn = scheduleClock(student.scheduleIn);
  const tOut = scheduleClock(student.scheduleOut);
  const official = tIn && tOut ? `${tIn} - ${tOut}` : '';
  const requiredMinutes = (student.hoursPerDay || 8) * 60;

  const grouped = groupByMonth(logs);
  const keys = [...grouped.keys()].sort();
  if (!keys.length) throw new Error('No valid time logs to export.');

  keys.forEach((key, i) => {
    if (i > 0) doc.addPage();
    const [year, month] = key.split('-').map(Number);
    const { rows, underTotal, workedTotal } = buildRows(grouped.get(key) ?? [], requiredMinutes);
    drawCopy(doc, (215.9 - COPY_WIDTH) / 2, {
      name: student.name,
      studentNumber: student.studentNumber ?? '',
      company: student.company,
      scope: scopeOf(student),
      monthLabel: MONTHS[month - 1],
      year,
      official,
      rows,
      underTotal,
      workedTotal,
    });
  });

  // base64 output (not doc.save) — there's no browser download in RN
  const base64 = doc.output('datauristring').split(',')[1];
  const safeName = student.name.replace(/\s+/g, '_') || 'Student';
  await deliver(`${safeName}_DTR${fileSuffix(range)}.pdf`, base64, 'base64', 'application/pdf');
}

/* ── CSV ──────────────────────────────────────────────────────── */
export async function exportDtrCsv(
  allLogs: any[],
  student: DtrStudent,
  range?: DateRange | null,
) {
  const { info, headers, rows } = buildTable(allLogs, student, range, false);

  // Title block, blank line, then the table
  const lines: Cell[][] = [['DAILY TIME RECORD'], ...info, [], headers, ...rows];

  const csv = lines.map(csvLine).join('\r\n');

  // BOM so Excel opens it as UTF-8 (keeps "ñ" and other accents intact)
  await deliver(`${baseName(student)}${fileSuffix(range)}.csv`, '\uFEFF' + csv, 'utf8', 'text/csv');
}

/* ── Excel (.xlsx) ────────────────────────────────────────────── */
export async function exportDtrXlsx(
  allLogs: any[],
  student: DtrStudent,
  range?: DateRange | null,
) {
  const { info, headers, rows } = buildTable(allLogs, student, range, true);
  const lastCol = headers.length - 1;

  const aoa: Cell[][] = [['DAILY TIME RECORD'], ...info, [], headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Title spans the whole table; each info value spans from column B to the end
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
    ...info.map((_, i) => ({ s: { r: i + 1, c: 1 }, e: { r: i + 1, c: lastCol } })),
  ];

  ws['!cols'] = [
    { wch: 16 }, // Date
    { wch: 11 }, // Time In
    { wch: 11 }, // Break Out
    { wch: 11 }, // Break In
    { wch: 11 }, // Time Out
    { wch: 14 }, // Duration (hrs)
    { wch: 13 }, // Status
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'DTR');

  const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
  await deliver(
    `${baseName(student)}${fileSuffix(range)}.xlsx`,
    base64,
    'base64',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

/* ── shared table for CSV + Excel ─────────────────────────────── */
function baseName(student: DtrStudent) {
  return `${student.name.replace(/\s+/g, '_') || 'Student'}_DTR`;
}

function buildTable(
  allLogs: any[],
  student: DtrStudent,
  range: DateRange | null | undefined,
  numericDuration: boolean,
) {
  const logs = filterLogsByRange(allLogs, range);
  if (!logs.length) throw new Error('No time logs in the selected period.');

  const tIn = scheduleClock12(student.scheduleIn);
  const tOut = scheduleClock12(student.scheduleOut);
  const schedule = tIn && tOut ? `${tIn} - ${tOut}` : 'Not set';

  // Period = first to last log date in the export
  const dates = logs
    .map((l: any) => new Date(l.time_in))
    .filter((d: Date) => !isNaN(d.getTime()))
    .sort((a: Date, b: Date) => a.getTime() - b.getTime());
  const period = dates.length
    ? `${format(dates[0], 'MMM dd, yyyy')} - ${format(dates[dates.length - 1], 'MMM dd, yyyy')}`
    : '';

  const info: Cell[][] = [
    ['Name', student.name],
    ['Company', student.company || 'Not assigned'],
    ['Scheduled Time', schedule],
    ['Period', period],
  ];

  const headers = ['Date', 'Time In', 'Break Out', 'Break In', 'Time Out', 'Duration (hrs)', 'Status'];
  const t = (v?: string | null) => (v ? format(new Date(v), 'hh:mm a') : '');

  const rows: Cell[][] = logs.map((l: any) => [
    l.time_in ? format(new Date(l.time_in), 'MMM dd, yyyy') : '',
    t(l.time_in),
    t(l.break_out),
    t(l.break_in),
    l.is_open ? 'Active' : t(l.time_out),
    l.duration_hours != null
      ? numericDuration
        ? Number(Number(l.duration_hours).toFixed(2)) // real number so Excel can SUM it
        : Number(l.duration_hours).toFixed(2)
      : 'In Progress',
    l.verification_method === 'auto_closed_missed_punch_out' ? 'Auto-closed' : 'Completed',
  ]);

  return { info, headers, rows };
}

/* ── Blank templates ──────────────────────────────────────────────
 * For when the supervisor doesn't use the system. Company and official hours
 * are prefilled; name, student number, month and times are left blank to be
 * written in by hand. Same files as the web templates.
 */

export type DtrTemplateCompany = {
  name: string;
  /** "HH:mm" or "HH:mm:ss" from the company schedule */
  scheduleIn?: string | null;
  scheduleOut?: string | null;
};

const templateFileBase = (company: DtrTemplateCompany) =>
  `${company.name.trim().replace(/[^\w-]+/g, '_') || 'Company'}_DTR_Template`;

/** Blank Form 48 PDF with the company and official hours filled in. */
export async function exportDtrTemplatePdf(company: DtrTemplateCompany) {
  const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'portrait' });

  const tIn = scheduleClock(company.scheduleIn);
  const tOut = scheduleClock(company.scheduleOut);

  const rows: Cell[][] = Array.from({ length: 31 }, (_, i) => [i + 1, '', '', '', '', '', '', '']);

  drawCopy(doc, (215.9 - COPY_WIDTH) / 2, {
    name: '',
    company: company.name,
    monthLabel: '',
    year: 0,
    official: tIn && tOut ? `${tIn} - ${tOut}` : '',
    rows,
    underTotal: 0,
    workedTotal: 0,
    blank: true,
  });

  const base64 = doc.output('datauristring').split(',')[1];
  await deliver(`${templateFileBase(company)}.pdf`, base64, 'base64', 'application/pdf');
}

/** Days per weekly template (Monday to Saturday); unused days stay blank. */
const WEEKLY_TEMPLATE_DAYS = 6;

/**
 * Blank weekly report CSV, in the layout the attendance import reads as a weekly
 * report: each day is a Morning row and an Afternoon row with Date, Session,
 * Time In, Time Out, Accomplishments and Attachments.
 */
export async function exportDtrTemplateCsv(company: DtrTemplateCompany) {
  const tIn = scheduleClock12(company.scheduleIn);
  const tOut = scheduleClock12(company.scheduleOut);
  const schedule = tIn && tOut ? `${tIn} - ${tOut}` : 'Not set';

  const dayRows: Cell[][] = Array.from({ length: WEEKLY_TEMPLATE_DAYS }, () => [
    ['', 'Morning', '', '', '', ''],
    ['', 'Afternoon', '', '', '', ''],
  ]).flat();

  const lines: Cell[][] = [
    ['WEEKLY REPORT'],
    ['Name', ''],
    ['Student Number', ''],
    ['Company', company.name],
    ['Scheduled Time', schedule],
    ['Week No.', ''],
    [],
    // The importer reads past these lines. Don't start one with "Student Number:" or
    // "Company:", or it will be read as the actual value.
    ['HOW TO FILL IN (type in the empty cells; do not rename or move the labels and column titles)'],
    ['1. Student Number - beside the label above, exactly as recorded in the system (e.g. 2024-1-05820)'],
    ['2. Date - write it on the Morning row of each day (e.g. 09/28/2026); the Afternoon row below it is the same day'],
    ['3. Times - include AM or PM (e.g. 8:00 AM and 12:00 PM) or use 24-hour time (08:00 and 12:00)'],
    ['4. Each session needs both Time In and Time Out. The Afternoon must start after the Morning ends'],
    ['5. Half day - fill in only the Morning or only the Afternoon row'],
    ['6. Days not worked - leave the whole Morning and Afternoon rows blank'],
    ['7. Accomplishments - what you did in that session (Morning and Afternoon together up to 1000 characters)'],
    ['8. Photos - put each picture in the Attachments cell of its row (Insert > Pictures > Place over Cells)'],
    ['9. Save as Excel Workbook (.xlsx) if you added photos; a CSV cannot keep pictures. Without photos, CSV is fine'],
    ['10. Do not add totals or signatures below the table'],
    [],
    ['Date', 'Session', 'Time In', 'Time Out', 'Accomplishments', 'Attachments'],
    ...dayRows,
  ];

  // BOM so Excel opens it as UTF-8 (keeps "ñ" and other accents intact)
  await deliver(
    `${templateFileBase(company)}.csv`,
    '\uFEFF' + lines.map(csvLine).join('\r\n'),
    'utf8',
    'text/csv',
  );
}