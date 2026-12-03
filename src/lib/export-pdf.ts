import jsPDF from 'jspdf';
import autoTable, { CellHookData, RowInput, Styles, UserOptions } from 'jspdf-autotable';
import { Citation, ComparisonTable, ReviewFinding, StandaloneReview, TableRow } from '@/types';
import { BRAND, EXPORT_FOOTER, EXPORT_FOOTER_COMPARISON, Pill, impactPill, verdictPill } from '@/lib/brand';
import { FontSetup, registerInter } from '@/lib/pdf-font';
import {
  OUTSAIL_LOGO_ASPECT,
  OUTSAIL_LOGO_PNG_BASE64,
} from '@/lib/export-assets/logo';

/**
 * The client-facing PDF deliverable.
 *
 * Laid out as a consulting document rather than a dump of the table: a logo
 * header, a strip of headline figures, then quiet tables with horizontal rules
 * only. Nothing here reads or changes a number — every figure comes straight
 * from the stored analysis.
 */

// Landscape A4 in millimetres.
const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN = 16;
const CONTENT_W = PAGE_W - MARGIN * 2;

/** Footer baseline, and the line content must never cross. */
const FOOTER_Y = PAGE_H - 10;
const CONTENT_BOTTOM = PAGE_H - 18;

/** Where tables resume on a continuation page. */
const PAGE_TOP = 18;

interface Ctx {
  doc: jsPDF;
  font: FontSetup;
  footerLabel: string;
}

function text(ctx: Ctx, value: string): string {
  return ctx.font.sanitize(value);
}

function setColor(doc: jsPDF, which: 'text' | 'fill' | 'draw', rgb: [number, number, number]) {
  if (which === 'text') doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  else if (which === 'fill') doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  else doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
}

// ─── Header ──────────────────────────────────────────────────────────────────

function drawHeader(ctx: Ctx, title: string, clientName: string): number {
  const { doc } = ctx;

  const logoW = 40;
  const logoH = logoW / OUTSAIL_LOGO_ASPECT;
  try {
    doc.addImage(OUTSAIL_LOGO_PNG_BASE64, 'PNG', MARGIN, 12, logoW, logoH, undefined, 'FAST');
  } catch (error) {
    // A missing logo must not cost the client their document.
    console.error('[pdf] logo could not be drawn:', error);
  }

  let y = 12 + logoH + 11;

  ctx.font.set(doc, 'bold');
  doc.setFontSize(23);
  setColor(doc, 'text', BRAND.navy);
  doc.text(text(ctx, title), MARGIN, y);

  y += 7.5;
  ctx.font.set(doc, 'semibold');
  doc.setFontSize(12);
  setColor(doc, 'text', BRAND.accent);
  doc.text(text(ctx, clientName), MARGIN, y);

  y += 5.5;
  ctx.font.set(doc, 'regular');
  doc.setFontSize(8);
  setColor(doc, 'text', BRAND.muted);
  doc.text(text(ctx, `Generated ${new Date().toLocaleDateString('en-US')}`), MARGIN, y);

  y += 4;
  setColor(doc, 'draw', BRAND.accent);
  doc.setLineWidth(0.5);
  doc.line(MARGIN, y, PAGE_W - MARGIN, y);

  return y + 9;
}

// ─── Summary strip ───────────────────────────────────────────────────────────

interface SummaryCard {
  label: string;
  value: string;
}

/**
 * Headline figures, lifted verbatim from the Totals section. Rows that are not
 * present simply do not get a card — nothing is derived or recomputed here.
 */
function summaryCards(table: ComparisonTable): SummaryCard[] {
  const totals = table.sections?.find((s) => s.name === 'Totals');
  const vendorIdx = 0;
  const cards: SummaryCard[] = [];

  const pick = (rowId: string, label: string) => {
    const row = totals?.rows.find((r) => r.id === rowId);
    const display = row?.values?.[vendorIdx]?.display;
    if (display) cards.push({ label, value: display });
  };

  pick('year1', 'Year 1 Total');
  pick('year2', 'Year 2 Total');
  pick('total3yr', '3-Year Total');

  if (table.normalizedHeadcount > 0) {
    cards.push({
      label: 'Headcount normalized to',
      value: table.normalizedHeadcount.toLocaleString('en-US'),
    });
  }

  return cards.slice(0, 4);
}

function drawSummaryStrip(ctx: Ctx, cards: SummaryCard[], y: number): number {
  if (cards.length === 0) return y;
  const { doc } = ctx;

  const gap = 5;
  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 21;

  cards.forEach((card, i) => {
    const x = MARGIN + i * (cardW + gap);
    setColor(doc, 'fill', BRAND.tint);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'F');

    ctx.font.set(doc, 'semibold');
    doc.setFontSize(6.8);
    setColor(doc, 'text', BRAND.muted);
    doc.text(text(ctx, card.label.toUpperCase()), x + 6, y + 7.5);

    ctx.font.set(doc, 'bold');
    doc.setFontSize(16);
    setColor(doc, 'text', BRAND.navy);
    doc.text(text(ctx, card.value), x + 6, y + 16.5);
  });

  return y + cardH + 11;
}

// ─── Section headings ────────────────────────────────────────────────────────

/**
 * A navy heading over a short accent rule. Breaks the page first when the
 * heading would be stranded at the bottom with nothing under it.
 */
function sectionHeading(ctx: Ctx, title: string, y: number, spaceNeeded = 34): number {
  const { doc } = ctx;

  if (y + spaceNeeded > CONTENT_BOTTOM) {
    doc.addPage();
    y = PAGE_TOP;
  }

  setColor(doc, 'draw', BRAND.accent);
  doc.setLineWidth(1.1);
  doc.line(MARGIN, y, MARGIN + 13, y);

  ctx.font.set(doc, 'bold');
  doc.setFontSize(12.5);
  setColor(doc, 'text', BRAND.navy);
  doc.text(text(ctx, title), MARGIN, y + 7);

  return y + 13;
}

/**
 * When a table spills onto another page the reader otherwise meets a bare
 * column header with no idea which section it belongs to.
 */
function drawContinued(ctx: Ctx, title: string, pageNumber: number) {
  if (pageNumber <= 1) return;
  const { doc } = ctx;
  ctx.font.set(doc, 'semibold');
  doc.setFontSize(8.5);
  setColor(doc, 'text', BRAND.navy);
  doc.text(text(ctx, `${title} (continued)`), MARGIN, PAGE_TOP - 4);
}

// ─── Pills ───────────────────────────────────────────────────────────────────

function drawPill(ctx: Ctx, x: number, y: number, pill: Pill): number {
  const { doc } = ctx;
  ctx.font.set(doc, 'semibold');
  doc.setFontSize(6.6);

  const label = text(ctx, pill.label);
  const padX = 2.6;
  const w = doc.getTextWidth(label) + padX * 2;
  const h = 4.6;

  setColor(doc, 'fill', pill.bg);
  doc.roundedRect(x, y, w, h, 2.3, 2.3, 'F');
  setColor(doc, 'text', pill.text);
  doc.text(label, x + padX, y + 3.2);
  return w;
}

// ─── Table styling ───────────────────────────────────────────────────────────

/**
 * autoTable picks its own font and defaults to Helvetica, so the family has to
 * be named in the styles or every cell silently falls back and the semibold
 * weight resolves to nothing.
 */
function bodyFont(ctx: Ctx): string {
  return ctx.font.embedded ? 'Inter' : 'helvetica';
}

/**
 * jsPDF accepts the registered 'semibold' style at runtime, but autoTable's
 * FontStyle union only knows the four standard names, so it needs a cast.
 */
function emphasis(ctx: Ctx): NonNullable<Styles['fontStyle']> {
  return (ctx.font.embedded ? 'semibold' : 'bold') as NonNullable<Styles['fontStyle']>;
}

function baseStyles(ctx: Ctx): Partial<Styles> {
  return {
    font: bodyFont(ctx),
    fontSize: 8,
    cellPadding: { top: 2.6, right: 3, bottom: 2.6, left: 3 },
    lineWidth: 0,
    valign: 'top',
  };
}

function headStyles(ctx: Ctx): Partial<Styles> {
  return {
    font: bodyFont(ctx),
    fillColor: BRAND.white,
    textColor: BRAND.muted,
    fontSize: 6.8,
    fontStyle: emphasis(ctx),
    cellPadding: { top: 1, right: 3, bottom: 3, left: 3 },
    lineWidth: 0,
  };
}

/** One thin rule under each body row, instead of a boxed grid. */
function drawRowDivider(ctx: Ctx, data: CellHookData) {
  if (data.section !== 'body') return;
  const { doc } = ctx;
  setColor(doc, 'draw', BRAND.border);
  doc.setLineWidth(0.15);
  const y = data.cell.y + data.cell.height;
  doc.line(data.cell.x, y, data.cell.x + data.cell.width, y);
}

/** A rule under the column headers, slightly stronger than the row rules. */
function drawHeadDivider(ctx: Ctx, data: CellHookData) {
  if (data.section !== 'head') return;
  const { doc } = ctx;
  setColor(doc, 'draw', BRAND.border);
  doc.setLineWidth(0.4);
  const y = data.cell.y + data.cell.height;
  doc.line(data.cell.x, y, data.cell.x + data.cell.width, y);
}

function lastY(doc: jsPDF): number {
  return (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

// ─── Cost table ──────────────────────────────────────────────────────────────

type RowKind = 'data' | 'pepm' | 'subtotal' | 'grand';

function rowKind(row: TableRow, sectionName: string): RowKind {
  if (sectionName === 'Totals' && row.id === 'total3yr') return 'grand';
  if (row.isSubtotal || row.isSectionSubtotal) return 'subtotal';
  if (row.isPepm) return 'pepm';
  return 'data';
}

function drawCostSections(ctx: Ctx, table: ComparisonTable, startY: number): number {
  const { doc } = ctx;
  let y = startY;

  for (const section of table.sections) {
    const kinds = section.rows.map((r) => rowKind(r, section.name));

    const body: RowInput[] = section.rows.map((row) => [
      // The stored label carries a "↳" that no sane PDF font has; the row is
      // indented instead, which is what it was trying to convey.
      text(ctx, row.label.replace(/^\s*↳\s*/, '')),
      ...row.values.map((v) => text(ctx, v?.display ?? '')),
    ]);

    y = sectionHeading(ctx, section.name, y);

    autoTable(doc, {
      startY: y,
      head: [['CATEGORY', ...table.vendors.map((v) => v.toUpperCase())]],
      body,
      theme: 'plain',
      styles: { ...baseStyles(ctx), textColor: BRAND.body },
      headStyles: headStyles(ctx),
      columnStyles: {
        0: { cellWidth: 95 },
        ...Object.fromEntries(
          table.vendors.map((_, i) => [i + 1, { halign: 'right' as const }])
        ),
      },
      margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
      // Never strand the column headers at the foot of a page.
      rowPageBreak: 'avoid',
      didDrawPage: (data) => drawContinued(ctx, section.name, data.pageNumber),
      didParseCell: (data) => {
        // headStyles wins over columnStyles for head cells, so the money
        // columns need their alignment restored here or the labels sit left
        // of the figures beneath them.
        if (data.section === 'head' && data.column.index > 0) {
          data.cell.styles.halign = 'right';
          return;
        }
        if (data.section !== 'body') return;
        const kind = kinds[data.row.index];

        if (kind === 'grand') {
          data.cell.styles.fillColor = BRAND.navy;
          data.cell.styles.textColor = BRAND.white;
          data.cell.styles.fontStyle = 'bold';
        } else if (kind === 'subtotal') {
          data.cell.styles.fillColor = BRAND.tint;
          data.cell.styles.textColor = BRAND.navy;
          data.cell.styles.fontStyle = 'bold';
        } else if (kind === 'pepm') {
          data.cell.styles.textColor = BRAND.muted;
          data.cell.styles.fontSize = 7.2;
          if (data.column.index === 0) {
            data.cell.styles.cellPadding = { top: 1.8, right: 3, bottom: 1.8, left: 9 };
          }
        }
      },
      didDrawCell: (data) => {
        // Tinted and navy rows carry their own edge; a rule would muddy them.
        if (data.section === 'body' && kinds[data.row.index] === 'data') {
          drawRowDivider(ctx, data);
        }
        drawHeadDivider(ctx, data);
      },
    });

    y = lastY(doc) + 10;
  }

  return y;
}

// ─── One section, one page ───────────────────────────────────────────────────

/**
 * Open a fresh page and head it. Each narrative section gets its own page so a
 * reader can put one in front of a client without the one before it bleeding in.
 */
function startSectionPage(ctx: Ctx, title: string): number {
  ctx.doc.addPage();
  return sectionHeading(ctx, title, PAGE_TOP, 0);
}

/** Table options, built fresh per attempt so the font size can vary. */
type TableBuild = (ctx: Ctx, fontSize: number, startY: number) => UserOptions;

/** Type sizes tried in order; the last is the floor. */
const FIT_SIZES = [8, 7.4, 6.9, 6.5];

/**
 * Does this table fit on one page at this size?
 *
 * Measured by drawing it on a throwaway document — autoTable's layout depends
 * on real font metrics, so estimating from string lengths is not reliable
 * enough to lay out a client deliverable.
 */
function fitsOnOnePage(ctx: Ctx, build: TableBuild, fontSize: number, startY: number): boolean {
  try {
    const scratch = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const scratchCtx: Ctx = {
      doc: scratch,
      font: registerInter(scratch),
      footerLabel: ctx.footerLabel,
    };
    autoTable(scratch, build(scratchCtx, fontSize, startY));
    const pages = (scratch as unknown as { internal: { getNumberOfPages: () => number } })
      .internal.getNumberOfPages();
    return pages === 1;
  } catch (error) {
    // If measurement fails, fall back to drawing at full size rather than
    // shrinking text on a guess.
    console.error('[pdf] could not measure table fit:', error);
    return true;
  }
}

/**
 * Draw a table sized to sit on a single page, stepping the type down when it
 * would otherwise spill. Nothing is ever dropped: content that will not fit
 * even at the smallest size simply flows onto another page.
 */
function renderFitted(ctx: Ctx, build: TableBuild, startY: number): number {
  for (let i = 0; i < FIT_SIZES.length; i++) {
    const size = FIT_SIZES[i];
    const isFloor = i === FIT_SIZES.length - 1;
    if (isFloor || fitsOnOnePage(ctx, build, size, startY)) {
      autoTable(ctx.doc, build(ctx, size, startY));
      return lastY(ctx.doc) + 9;
    }
  }
  return startY;
}

// ─── Review tables ───────────────────────────────────────────────────────────

function findingsTable(title: string, findings: ReviewFinding[]): TableBuild {
  return (ctx, fontSize, startY) => ({
    startY,
    head: [['IMPACT', 'FINDING', 'DETAIL', 'EST. ANNUAL VALUE']],
    body: findings.map((f) => [
      '', // pill drawn in didDrawCell
      text(ctx, f.title || ''),
      text(ctx, f.detail || ''),
      typeof f.estimatedValue === 'number' && f.estimatedValue !== 0
        ? `$${Math.round(Math.abs(f.estimatedValue)).toLocaleString('en-US')}`
        : '\u2014',
    ]) as RowInput[],
    theme: 'plain',
    styles: { ...baseStyles(ctx), fontSize, textColor: BRAND.body },
    headStyles: headStyles(ctx),
    columnStyles: {
      0: { cellWidth: 20 },
      1: { cellWidth: 58, textColor: BRAND.navy, fontStyle: emphasis(ctx) },
      2: { cellWidth: 158 },
      3: { cellWidth: 29, halign: 'right' },
    },
    margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
    rowPageBreak: 'avoid',
    didDrawPage: (data) => drawContinued(ctx, title, data.pageNumber),
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index === 3) {
        data.cell.styles.halign = 'right';
      }
    },
    didDrawCell: (data) => {
      drawHeadDivider(ctx, data);
      if (data.section !== 'body') return;
      drawRowDivider(ctx, data);
      if (data.column.index === 0) {
        drawPill(ctx, data.cell.x + 3, data.cell.y + 2.4, impactPill(findings[data.row.index].severity));
      }
    },
  });
}

function drawFindings(ctx: Ctx, title: string, findings: ReviewFinding[]): void {
  if (findings.length === 0) return;
  const y = startSectionPage(ctx, title);
  renderFitted(ctx, findingsTable(title, findings), y);
}

function benchmarksTable(review: StandaloneReview): TableBuild {
  return (ctx, fontSize, startY) => ({
    startY,
    head: [['METRIC', 'THIS QUOTE', 'COMPARABLE DEALS', 'READ']],
    body: review.benchmarks.map((b) => [
      text(ctx, b.metric || ''),
      text(ctx, b.thisQuote || '\u2014'),
      text(ctx, b.benchmark || 'No data'),
      text(ctx, b.detail || ''),
    ]) as RowInput[],
    theme: 'plain',
    styles: { ...baseStyles(ctx), fontSize, textColor: BRAND.body },
    headStyles: headStyles(ctx),
    columnStyles: {
      0: { cellWidth: 42, textColor: BRAND.navy, fontStyle: emphasis(ctx) },
      1: { cellWidth: 46 },
      2: { cellWidth: 58 },
      // Room above the text for the verdict pill.
      3: { cellWidth: 119, cellPadding: { top: 8.4, right: 3, bottom: 2.6, left: 3 } },
    },
    margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
    rowPageBreak: 'avoid',
    didDrawPage: (data) => drawContinued(ctx, 'Benchmarks', data.pageNumber),
    didDrawCell: (data) => {
      drawHeadDivider(ctx, data);
      if (data.section !== 'body') return;
      drawRowDivider(ctx, data);
      if (data.column.index === 3) {
        drawPill(ctx, data.cell.x + 3, data.cell.y + 2.4, verdictPill(review.benchmarks[data.row.index].verdict));
      }
    },
  });
}

function drawBenchmarks(ctx: Ctx, review: StandaloneReview): void {
  if (review.benchmarks.length === 0) return;
  const y = startSectionPage(ctx, 'Benchmarks');
  renderFitted(ctx, benchmarksTable(review), y);
}

// ─── Note lists ──────────────────────────────────────────────────────────────

function notesTable(title: string, notes: string[]): TableBuild {
  return (ctx, fontSize, startY) => ({
    startY,
    body: notes.map((note) => ['\u2022', text(ctx, note)]) as RowInput[],
    theme: 'plain',
    styles: { ...baseStyles(ctx), fontSize, textColor: BRAND.body },
    columnStyles: {
      0: { cellWidth: 5, textColor: BRAND.accent },
      1: { cellWidth: CONTENT_W - 5 },
    },
    margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
    rowPageBreak: 'auto',
    didDrawPage: (data) => drawContinued(ctx, title, data.pageNumber),
  });
}

/**
 * Bulleted prose on its own page, rendered through autoTable so pagination is
 * handled per item. The original drew these by hand and only checked the
 * cursor before a block, which is how a Next Steps bullet ended up printed
 * across the page footer.
 */
function drawNotes(ctx: Ctx, title: string, notes: string[]): void {
  if (notes.length === 0) return;
  const y = startSectionPage(ctx, title);
  renderFitted(ctx, notesTable(title, notes), y);
}

/**
 * Vendor notes keep their per-vendor sub-headings, so this is several tables
 * rather than one and is not auto-fitted; with a vendor per column in a
 * comparison it is routinely longer than a page and flows.
 */
function drawVendorNotes(ctx: Ctx, vendorNotes: Record<string, string[]>): void {
  const entries = Object.entries(vendorNotes).filter(([, notes]) => notes.length > 0);
  if (entries.length === 0) return;
  const { doc } = ctx;

  let y = startSectionPage(ctx, 'Vendor Notes');

  for (const [vendor, notes] of entries) {
    if (y + 16 > CONTENT_BOTTOM) {
      doc.addPage();
      y = PAGE_TOP;
    }
    ctx.font.set(doc, 'semibold');
    doc.setFontSize(9);
    setColor(doc, 'text', BRAND.navy);
    doc.text(text(ctx, vendor), MARGIN, y + 3);
    y += 6;

    autoTable(doc, {
      startY: y,
      body: notes.map((note) => ['\u2022', text(ctx, note)]),
      theme: 'plain',
      styles: { ...baseStyles(ctx), textColor: BRAND.body, fontSize: 8 },
      columnStyles: {
        0: { cellWidth: 5, textColor: BRAND.accent },
        1: { cellWidth: CONTENT_W - 10 },
      },
      margin: { left: MARGIN + 5, right: MARGIN, top: PAGE_TOP, bottom: PAGE_H - CONTENT_BOTTOM },
      rowPageBreak: 'auto',
    });

    y = lastY(doc) + 7;
  }
}

// ─── Footer ──────────────────────────────────────────────────────────────────

function drawFooters(ctx: Ctx) {
  const { doc } = ctx;
  const pageCount = (doc as unknown as { internal: { getNumberOfPages: () => number } })
    .internal.getNumberOfPages();

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    setColor(doc, 'draw', BRAND.border);
    doc.setLineWidth(0.15);
    doc.line(MARGIN, FOOTER_Y - 4.5, PAGE_W - MARGIN, FOOTER_Y - 4.5);

    ctx.font.set(doc, 'regular');
    doc.setFontSize(7);
    setColor(doc, 'text', BRAND.muted);
    doc.text(text(ctx, ctx.footerLabel), PAGE_W / 2, FOOTER_Y, { align: 'center' });
    doc.text(text(ctx, `Page ${i} of ${pageCount}`), PAGE_W - MARGIN, FOOTER_Y, { align: 'right' });
  }
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export function generatePdfBuffer(
  comparisonData: ComparisonTable,
  standardizationNotes: string[],
  vendorNotes: Record<string, string[]>,
  nextSteps: string[],
  citations: Citation[],
  projectName: string,
  /** Present only for standalone analyses, which get the review section. */
  review: StandaloneReview | null = null,
  /** Shown as the subtitle; falls back to the project name. */
  clientName?: string
): Buffer {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const font = registerInter(doc);
  const isReview = !!review;

  const ctx: Ctx = {
    doc,
    font,
    footerLabel: isReview ? EXPORT_FOOTER : EXPORT_FOOTER_COMPARISON,
  };

  let y = drawHeader(
    ctx,
    isReview ? 'Proposal Review' : 'Proposal Comparison',
    clientName || projectName
  );

  y = drawSummaryStrip(ctx, summaryCards(comparisonData), y);
  drawCostSections(ctx, comparisonData, y);

  // The narrative sections differ by what the document is for. A single quote
  // is read for its fine print and what it leaves out; a side-by-side is read
  // for how the columns were made comparable and what to do next. Showing both
  // sets in both documents made each one noisier than it needed to be.
  if (review) {
    drawFindings(ctx, 'Fine Print', review.costNuances);
    drawFindings(ctx, 'To Be Clarified', review.missingItems);
    drawBenchmarks(ctx, review);
  } else {
    drawNotes(ctx, 'Standardization Notes', standardizationNotes);
    drawVendorNotes(ctx, vendorNotes);
    drawNotes(ctx, 'Next Steps', nextSteps);
  }

  drawFooters(ctx);

  return Buffer.from(doc.output('arraybuffer'));
}
