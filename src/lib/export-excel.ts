import ExcelJS from 'exceljs';
import { Citation, ComparisonTable, ReviewFinding, StandaloneReview, TableRow } from '@/types';
import { BRAND_ARGB, impactPill, verdictPill } from '@/lib/brand';
import { OUTSAIL_LOGO_ASPECT, OUTSAIL_LOGO_PNG_BASE64 } from '@/lib/export-assets/logo';

/**
 * The working-copy Excel deliverable.
 *
 * Built with ExcelJS rather than SheetJS: the community build of SheetJS
 * silently drops cell styles on write, so fills, fonts, freeze panes and tab
 * colours are not expressible there. (SheetJS still reads uploaded files in
 * file-parser.ts; only the export moved.)
 *
 * Money is written as real numbers so the sheet can be worked in, and
 * subtotals become live formulas wherever the arithmetic is genuinely a plain
 * sum of the rows above — see `sumFormula` for why that is checked rather than
 * assumed.
 */

const FONT = 'Inter';
const MONEY_FORMAT = '$#,##0;-$#,##0';

const SECTION_SUBTOTAL_IDS = new Set([
  'sw_section_subtotal',
  'impl_section_subtotal',
  'svc_section_subtotal',
]);

type Ws = ExcelJS.Worksheet;

function body(size = 10): Partial<ExcelJS.Font> {
  return { name: FONT, size, color: { argb: BRAND_ARGB.body } };
}

function navyBold(size = 10): Partial<ExcelJS.Font> {
  return { name: FONT, size, bold: true, color: { argb: BRAND_ARGB.navy } };
}

function whiteBold(size = 10): Partial<ExcelJS.Font> {
  return { name: FONT, size, bold: true, color: { argb: BRAND_ARGB.white } };
}

function fill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function thinBottom(): Partial<ExcelJS.Borders> {
  return { bottom: { style: 'thin', color: { argb: BRAND_ARGB.border } } };
}

/**
 * Header strip with white bold text, frozen in place by the caller.
 *
 * The cost sheet passes accent blue so its column header does not merge into
 * the navy section band immediately beneath it; every other sheet is navy.
 */
function headerRow(ws: Ws, values: string[], rowIndex: number, argb = BRAND_ARGB.navy) {
  const row = ws.getRow(rowIndex);
  values.forEach((value, i) => {
    const cell = row.getCell(i + 1);
    cell.value = value;
    cell.font = whiteBold(9);
    cell.fill = fill(argb);
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  row.height = 20;
}

function newSheet(wb: ExcelJS.Workbook, name: string, freezeRows: number): Ws {
  return wb.addWorksheet(name, {
    views: [{ showGridLines: false, state: 'frozen', ySplit: freezeRows }],
    properties: { tabColor: { argb: BRAND_ARGB.navy }, defaultRowHeight: 15 },
  });
}

/** A cell that holds prose rather than a figure. */
function textCell(cell: ExcelJS.Cell, value: string, opts: { muted?: boolean } = {}) {
  cell.value = value;
  cell.font = opts.muted
    ? { name: FONT, size: 10, italic: true, color: { argb: BRAND_ARGB.muted } }
    : body();
  cell.alignment = { wrapText: true, vertical: 'top' };
}

function moneyCell(cell: ExcelJS.Cell, amount: number) {
  // Whole dollars: the stored amounts carry cents from monthly-to-annual
  // conversions, which is noise in a cost summary.
  cell.value = Math.round(amount);
  cell.numFmt = MONEY_FORMAT;
  cell.font = body();
  cell.alignment = { horizontal: 'right', vertical: 'top' };
}

// ─── Cost breakdown ──────────────────────────────────────────────────────────

interface RowRef {
  row: TableRow;
  excelRow: number;
  isData: boolean;
}

/**
 * Build a SUM formula only when it actually reproduces the stored figure.
 *
 * Subtotals in this tool can legitimately exclude rows — an optional line the
 * advisor hid, for instance — so a blind SUM over the visible rows would
 * quietly contradict the analysis. Where the arithmetic does not match, the
 * stored value is written as a literal instead.
 */
function sumFormula(
  refs: RowRef[],
  column: string,
  expected: number | null
): { formula: string; result: number } | null {
  const dataRows = refs.filter((r) => r.isData);
  if (dataRows.length === 0 || expected === null) return null;

  const total = dataRows.reduce((sum, r) => {
    const amount = r.row.values[0]?.amount;
    return sum + (typeof amount === 'number' ? Math.round(amount) : 0);
  }, 0);

  if (Math.round(expected) !== total) return null;

  const first = dataRows[0].excelRow;
  const last = dataRows[dataRows.length - 1].excelRow;
  return { formula: `SUM(${column}${first}:${column}${last})`, result: total };
}

function writeCostBreakdown(
  wb: ExcelJS.Workbook,
  table: ComparisonTable,
  projectName: string,
  clientName: string,
  isReview: boolean
) {
  const ws = newSheet(wb, 'Cost Breakdown', 0);
  const columnCount = table.vendors.length + 1;

  ws.getColumn(1).width = 56;
  for (let i = 0; i < table.vendors.length; i++) {
    ws.getColumn(i + 2).width = 22;
  }

  // Logo, sized against the column widths it sits over.
  try {
    const imageId = wb.addImage({
      base64: OUTSAIL_LOGO_PNG_BASE64,
      extension: 'png',
    });
    const logoWidth = 150;
    ws.addImage(imageId, {
      tl: { col: 0.25, row: 0.3 },
      ext: { width: logoWidth, height: logoWidth / OUTSAIL_LOGO_ASPECT },
    } as unknown as ExcelJS.ImageRange);
  } catch (error) {
    console.error('[xlsx] logo could not be embedded:', error);
  }
  ws.getRow(1).height = 32;

  const titleCell = ws.getCell('A3');
  titleCell.value = isReview ? 'Proposal Review' : 'Proposal Comparison';
  titleCell.font = { name: FONT, size: 18, bold: true, color: { argb: BRAND_ARGB.navy } };
  ws.getRow(3).height = 24;

  const clientCell = ws.getCell('A4');
  clientCell.value = clientName || projectName;
  clientCell.font = { name: FONT, size: 11, bold: true, color: { argb: BRAND_ARGB.accent } };

  const metaCell = ws.getCell('A5');
  metaCell.value = table.normalizedHeadcount
    ? `${projectName}  ·  Normalized to ${table.normalizedHeadcount.toLocaleString('en-US')} employees`
    : projectName;
  metaCell.font = { name: FONT, size: 9, color: { argb: BRAND_ARGB.muted } };

  let r = 7;
  headerRow(ws, ['Category', ...table.vendors], r, BRAND_ARGB.accent);
  const headerRowIndex = r;
  r += 1;

  // Column letters for the vendor columns, for formulas.
  const columnLetter = (index: number) => ws.getColumn(index + 2).letter;

  const sectionSubtotalCells: Record<string, string> = {};
  const discountRowNumbers: number[] = [];
  const totalsRowNumbers: Record<string, number> = {};

  for (const section of table.sections) {
    // Section band.
    const bandRow = ws.getRow(r);
    for (let c = 1; c <= columnCount; c++) {
      const cell = bandRow.getCell(c);
      cell.value = c === 1 ? section.name : '';
      cell.font = whiteBold(10);
      cell.fill = fill(BRAND_ARGB.navy);
      cell.alignment = { vertical: 'middle' };
    }
    bandRow.height = 18;
    r += 1;

    const refs: RowRef[] = [];
    for (const row of section.rows) {
      refs.push({
        row,
        excelRow: r,
        isData: !row.isSubtotal && !row.isSectionSubtotal && !row.isPepm && !row.isDelta,
      });

      const excelRow = ws.getRow(r);
      const labelCell = excelRow.getCell(1);
      textCell(labelCell, row.label.replace(/^\s*↳\s*/, ''));

      const isGrand = section.name === 'Totals' && row.id === 'total3yr';
      const isSubtotal = row.isSubtotal || row.isSectionSubtotal;

      if (row.isPepm) {
        labelCell.alignment = { ...labelCell.alignment, indent: 2 };
        labelCell.font = { name: FONT, size: 9, color: { argb: BRAND_ARGB.muted } };
      }

      row.values.forEach((value, vi) => {
        const cell = excelRow.getCell(vi + 2);
        if (typeof value?.amount === 'number') {
          moneyCell(cell, value.amount);
        } else {
          // "Included in bundle", "To be confirmed" and friends stay text.
          textCell(cell, value?.display ?? '', { muted: true });
          cell.alignment = { ...cell.alignment, horizontal: 'right' };
        }
      });

      for (let c = 1; c <= columnCount; c++) {
        const cell = excelRow.getCell(c);
        cell.border = thinBottom();
        if (isGrand) {
          cell.fill = fill(BRAND_ARGB.navy);
          cell.font = { ...(cell.font as ExcelJS.Font), ...whiteBold() };
        } else if (isSubtotal) {
          cell.fill = fill(BRAND_ARGB.tint);
          cell.font = { ...(cell.font as ExcelJS.Font), ...navyBold() };
        }
      }

      if (row.isDiscount && section.name === 'Discounts') discountRowNumbers.push(r);
      if (section.name === 'Totals') totalsRowNumbers[row.id] = r;
      if (SECTION_SUBTOTAL_IDS.has(row.id) || row.isSectionSubtotal) {
        sectionSubtotalCells[section.name] = `${columnLetter(0)}${r}`;
      }

      r += 1;
    }

    // Live subtotals, where the arithmetic really is a sum of the rows above.
    const subtotalRef = refs.find((x) => x.row.isSubtotal || x.row.isSectionSubtotal);
    if (subtotalRef && section.name !== 'Totals') {
      const letter = columnLetter(0);
      const expected = subtotalRef.row.values[0]?.amount ?? null;
      const formula = sumFormula(refs, letter, expected);
      if (formula) {
        const cell = ws.getCell(`${letter}${subtotalRef.excelRow}`);
        cell.value = { formula: formula.formula, result: formula.result };
        cell.numFmt = MONEY_FORMAT;
      }
    }

    r += 1; // breathing room between sections
  }

  // Totals that are plain arithmetic become formulas too.
  const letter = columnLetter(0);
  const cellFor = (id: string) =>
    totalsRowNumbers[id] ? `${letter}${totalsRowNumbers[id]}` : null;

  const subtotalRefs = [
    sectionSubtotalCells['Software Fees (Recurring)'],
    sectionSubtotalCells['Implementation Fees (One-Time)'],
    sectionSubtotalCells['Service Fees (Recurring)'],
  ].filter(Boolean) as string[];

  const amountOfTotal = (id: string): number | null => {
    const section = table.sections.find((s) => s.name === 'Totals');
    const amount = section?.rows.find((x) => x.id === id)?.values[0]?.amount;
    return typeof amount === 'number' ? Math.round(amount) : null;
  };

  const setFormula = (id: string, formula: string, expected: number | null) => {
    const ref = cellFor(id);
    if (!ref || expected === null) return;
    const cell = ws.getCell(ref);
    cell.value = { formula, result: expected };
    cell.numFmt = MONEY_FORMAT;
  };

  if (subtotalRefs.length === 3) {
    setFormula(
      'year1_before_discounts',
      `${subtotalRefs.join('+')}`,
      amountOfTotal('year1_before_discounts')
    );
  }
  if (discountRowNumbers.length > 0) {
    const first = discountRowNumbers[0];
    const last = discountRowNumbers[discountRowNumbers.length - 1];
    setFormula('year1_discounts', `SUM(${letter}${first}:${letter}${last})`, amountOfTotal('year1_discounts'));
  }
  const beforeRef = cellFor('year1_before_discounts');
  const discountsRef = cellFor('year1_discounts');
  if (beforeRef && discountsRef) {
    setFormula('year1', `${beforeRef}+${discountsRef}`, amountOfTotal('year1'));
  }
  const y1 = cellFor('year1');
  const y2 = cellFor('year2');
  const y3 = cellFor('year3');
  if (y1 && y2 && y3) {
    setFormula('total3yr', `${y1}+${y2}+${y3}`, amountOfTotal('total3yr'));
  }

  ws.views = [{ showGridLines: false, state: 'frozen', ySplit: headerRowIndex }];
}

// ─── Review sheets ───────────────────────────────────────────────────────────

function writeReview(wb: ExcelJS.Workbook, review: StandaloneReview) {
  const ws = newSheet(wb, 'Review', 1);
  ws.properties.tabColor = { argb: BRAND_ARGB.accent };

  ws.columns = [
    { width: 20 },
    { width: 12 },
    { width: 46 },
    { width: 92 },
    { width: 18 },
  ];

  headerRow(ws, ['Category', 'Impact', 'Finding', 'Detail', 'Est. annual value'], 1);

  const blocks: [string, ReviewFinding[]][] = [
    ['Cost nuance', review.costNuances],
    ['Missing item', review.missingItems],
    ['Negotiation lever', review.negotiationLevers],
  ];

  let r = 2;
  for (const [category, findings] of blocks) {
    for (const finding of findings) {
      const row = ws.getRow(r);
      textCell(row.getCell(1), category);

      const pill = impactPill(finding.severity);
      const impact = row.getCell(2);
      impact.value = pill.label;
      impact.fill = fill(pill.bgArgb);
      impact.font = { name: FONT, size: 10, bold: true, color: { argb: pill.textArgb } };
      impact.alignment = { horizontal: 'center', vertical: 'top' };

      const title = row.getCell(3);
      textCell(title, finding.title || '');
      title.font = navyBold();

      textCell(row.getCell(4), finding.detail || '');

      const value = row.getCell(5);
      if (typeof finding.estimatedValue === 'number' && finding.estimatedValue !== 0) {
        moneyCell(value, Math.abs(finding.estimatedValue));
      } else {
        textCell(value, '—', { muted: true });
        value.alignment = { ...value.alignment, horizontal: 'right' };
      }

      for (let c = 1; c <= 5; c++) row.getCell(c).border = thinBottom();
      r += 1;
    }
  }

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, r - 1), column: 5 } };
}

function writeBenchmarks(wb: ExcelJS.Workbook, review: StandaloneReview) {
  const ws = newSheet(wb, 'Benchmarks', 1);
  ws.properties.tabColor = { argb: BRAND_ARGB.accent };
  ws.columns = [{ width: 28 }, { width: 34 }, { width: 42 }, { width: 18 }, { width: 86 }];

  headerRow(ws, ['Metric', 'This quote', 'Comparable deals', 'Verdict', 'Detail'], 1);

  let r = 2;
  for (const b of review.benchmarks) {
    const row = ws.getRow(r);
    textCell(row.getCell(1), b.metric || '');
    row.getCell(1).font = navyBold();
    textCell(row.getCell(2), b.thisQuote || '');
    textCell(row.getCell(3), b.benchmark || 'No data');

    const pill = verdictPill(b.verdict);
    const verdict = row.getCell(4);
    verdict.value = pill.label;
    verdict.fill = fill(pill.bgArgb);
    verdict.font = { name: FONT, size: 10, bold: true, color: { argb: pill.textArgb } };
    verdict.alignment = { horizontal: 'center', vertical: 'top' };

    textCell(row.getCell(5), b.detail || '');
    for (let c = 1; c <= 5; c++) row.getCell(c).border = thinBottom();
    r += 1;
  }
}

// ─── Note sheets ─────────────────────────────────────────────────────────────

function writeVendorNotes(wb: ExcelJS.Workbook, vendorNotes: Record<string, string[]>) {
  const ws = newSheet(wb, 'Vendor Notes', 1);
  ws.columns = [{ width: 24 }, { width: 120 }];
  headerRow(ws, ['Vendor', 'Note'], 1);

  let r = 2;
  for (const [vendor, notes] of Object.entries(vendorNotes)) {
    for (const note of notes) {
      const row = ws.getRow(r);
      textCell(row.getCell(1), vendor);
      row.getCell(1).font = navyBold();
      textCell(row.getCell(2), note);
      row.getCell(1).border = thinBottom();
      row.getCell(2).border = thinBottom();
      r += 1;
    }
  }
}

function writeNoteList(wb: ExcelJS.Workbook, sheetName: string, header: string, notes: string[]) {
  const ws = newSheet(wb, sheetName, 1);
  ws.columns = [{ width: 4 }, { width: 140 }];
  headerRow(ws, ['', header], 1);

  notes.forEach((note, i) => {
    const row = ws.getRow(i + 2);
    // A bullet rather than a row number: numbering these would introduce
    // figures the analysis never contained.
    const marker = row.getCell(1);
    marker.value = '\u2022';
    marker.font = { name: FONT, size: 10, color: { argb: BRAND_ARGB.accent } };
    marker.alignment = { vertical: 'top', horizontal: 'center' };
    textCell(row.getCell(2), note);
    marker.border = thinBottom();
    row.getCell(2).border = thinBottom();
  });
}

function writeCitations(wb: ExcelJS.Workbook, citations: Citation[]) {
  const ws = newSheet(wb, 'Citations', 1);
  ws.columns = [{ width: 22 }, { width: 38 }, { width: 110 }];
  headerRow(ws, ['Vendor', 'Document', 'Excerpt'], 1);

  citations.forEach((c, i) => {
    const row = ws.getRow(i + 2);
    textCell(row.getCell(1), c.vendorName || '');
    row.getCell(1).font = navyBold();
    textCell(row.getCell(2), c.documentName || '');
    textCell(row.getCell(3), c.excerpt || '');
    for (let col = 1; col <= 3; col++) row.getCell(col).border = thinBottom();
  });
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export async function generateExcelBuffer(
  comparisonData: ComparisonTable,
  standardizationNotes: string[],
  vendorNotes: Record<string, string[]>,
  nextSteps: string[],
  citations: Citation[],
  projectName: string,
  review: StandaloneReview | null = null,
  clientName?: string
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'OutSail';
  wb.created = new Date();

  writeCostBreakdown(wb, comparisonData, projectName, clientName || projectName, !!review);

  if (review) {
    writeReview(wb, review);
    writeBenchmarks(wb, review);
  }

  writeVendorNotes(wb, vendorNotes);
  writeNoteList(wb, 'Standardization', 'Standardization note', standardizationNotes);
  writeNoteList(wb, 'Next Steps', 'Next step', nextSteps);
  writeCitations(wb, citations);

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
