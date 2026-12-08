import jsPDF from 'jspdf';
import autoTable, { CellHookData, RowInput, Styles, UserOptions } from 'jspdf-autotable';
import { Citation, ComparisonTable, ReviewFinding, StandaloneReview, TableRow } from '@/types';
import {
  BRAND,
  EXPORT_FOOTER,
  EXPORT_FOOTER_COMPARISON,
  INCLUDED_CHIP,
  Pill,
  Rgb,
  impactPill,
  verdictPill,
} from '@/lib/brand';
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

// ─── Vendor identity ─────────────────────────────────────────────────────────

/**
 * Fallback hues for vendors with no accent colour set, chosen to sit beside
 * the brand blue without clashing. Assigned by column order, so a given
 * document is at least internally consistent.
 */
const FALLBACK_VENDOR_HUES = ['#4277C7', '#2F8F6B', '#A8582F', '#6B4E9B', '#1E3A6B', '#9A6013'];

function parseHex(value: string | undefined | null): Rgb | null {
  if (!value) return null;
  const clean = value.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

/**
 * Darken a colour until it is readable as text on white. Vendor accents are
 * picked to look good as a brand swatch, not as 7pt type, so a bright one has
 * to be brought down before it can be set.
 */
function readableInk(rgb: Rgb): Rgb {
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  if (luminance <= 0.55) return rgb;
  const factor = 0.55 / luminance;
  return [
    Math.round(rgb[0] * factor),
    Math.round(rgb[1] * factor),
    Math.round(rgb[2] * factor),
  ];
}

interface VendorInk {
  /** The vendor's own colour, for swatches and rules. */
  swatch: Rgb;
  /** The same hue, darkened enough to read as small type. */
  ink: Rgb;
}

function vendorInks(vendors: string[], vendorColors?: Record<string, string>): VendorInk[] {
  return vendors.map((vendor, i) => {
    const swatch =
      parseHex(vendorColors?.[vendor]) ??
      parseHex(FALLBACK_VENDOR_HUES[i % FALLBACK_VENDOR_HUES.length])!;
    return { swatch, ink: readableInk(swatch) };
  });
}

/**
 * A row of colour swatches naming each vendor, so the column colours further
 * down mean something before the reader reaches a table.
 */
function drawVendorLegend(ctx: Ctx, vendors: string[], inks: VendorInk[], y: number): number {
  if (vendors.length < 2) return y;
  const { doc } = ctx;

  let x = MARGIN;
  ctx.font.set(doc, 'semibold');
  doc.setFontSize(8);

  vendors.forEach((vendor, i) => {
    const label = text(ctx, vendor);
    const width = doc.getTextWidth(label);

    setColor(doc, 'fill', inks[i].swatch);
    doc.roundedRect(x, y - 2.6, 3, 3, 0.6, 0.6, 'F');

    setColor(doc, 'text', inks[i].ink);
    doc.text(label, x + 4.6, y);
    x += width + 13;
  });

  return y + 7;
}

// ─── Header ──────────────────────────────────────────────────────────────────

function drawHeader(ctx: Ctx, title: string, clientName: string, headcount: number): number {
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
  const basis =
    headcount > 0 ? `  \u00B7  Normalized to ${headcount.toLocaleString('en-US')} employees` : '';
  doc.text(
    text(ctx, `Generated ${new Date().toLocaleDateString('en-US')}${basis}`),
    MARGIN,
    y
  );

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
  /** Set on per-vendor cards, so the colour matches that vendor's column. */
  ink?: VendorInk;
}

interface SummaryStrip {
  /** Small caption above the cards, when they all measure the same thing. */
  caption: string | null;
  cards: SummaryCard[];
}

function totalDisplay(table: ComparisonTable, rowId: string, vendorIndex: number): string | null {
  const totals = table.sections?.find((s) => s.name === 'Totals');
  return totals?.rows.find((r) => r.id === rowId)?.values?.[vendorIndex]?.display ?? null;
}

/**
 * Headline figures, lifted verbatim from the Totals section — nothing here is
 * derived or recomputed.
 *
 * With several vendors the strip becomes one card per vendor rather than one
 * per year. Showing Year 1 / Year 2 / 3-Year off the first column alone read
 * as though those were the deal's totals, when they were only the leftmost
 * vendor's. Per-vendor cards also do the work of a colour key.
 */
function summaryStrip(table: ComparisonTable, inks: VendorInk[]): SummaryStrip {
  const cards: SummaryCard[] = [];

  if (table.vendors.length > 1) {
    table.vendors.forEach((vendor, i) => {
      const display = totalDisplay(table, 'total3yr', i) ?? totalDisplay(table, 'year1', i);
      if (display) cards.push({ label: vendor, value: display, ink: inks[i] });
    });
    return { caption: '3-Year Total', cards: cards.slice(0, 5) };
  }

  const pick = (rowId: string, label: string) => {
    const display = totalDisplay(table, rowId, 0);
    if (display) cards.push({ label, value: display });
  };
  pick('year1', 'Year 1 Total');
  pick('year2', 'Year 2 Total');
  pick('total3yr', '3-Year Total');
  return { caption: null, cards: cards.slice(0, 4) };
}

function drawSummaryStrip(ctx: Ctx, strip: SummaryStrip, y: number): number {
  const { cards, caption } = strip;
  if (cards.length === 0) return y;
  const { doc } = ctx;

  if (caption) {
    ctx.font.set(doc, 'semibold');
    doc.setFontSize(6.8);
    setColor(doc, 'text', BRAND.muted);
    doc.text(text(ctx, caption.toUpperCase()), MARGIN, y);
    y += 4.5;
  }

  const gap = 5;
  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 21;

  cards.forEach((card, i) => {
    const x = MARGIN + i * (cardW + gap);
    setColor(doc, 'fill', BRAND.tint);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'F');

    let labelX = x + 6;
    if (card.ink) {
      // A swatch ties the card to its column further down the page.
      setColor(doc, 'fill', card.ink.swatch);
      doc.roundedRect(x + 6, y + 5, 2.6, 2.6, 0.6, 0.6, 'F');
      labelX = x + 10.2;
    }

    ctx.font.set(doc, 'semibold');
    doc.setFontSize(6.8);
    setColor(doc, 'text', card.ink ? card.ink.ink : BRAND.muted);
    doc.text(text(ctx, card.label.toUpperCase()), labelX, y + 7.5);

    ctx.font.set(doc, 'bold');
    doc.setFontSize(cards.length > 4 ? 13 : 16);
    setColor(doc, 'text', BRAND.navy);
    doc.text(text(ctx, card.value), x + 6, y + 16.5);
  });

  return y + cardH + 11;
}

// ─── Section headings ──// ─── Section headings ────────────────────────────────────────────────────────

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

/**
 * Is this value something the vendor already covers, rather than a price?
 * Read from the stored status where there is one, since the display string is
 * advisor-editable.
 */
function isIncludedValue(value: { status?: string; display?: string } | undefined): boolean {
  if (!value) return false;
  if (value.status) return value.status === 'included' || value.status === 'included_in_bundle';
  const display = (value.display || '').toLowerCase().trim();
  return display === 'included' || display === 'included in bundle';
}

/** autoTable normalizes padding to an object, but the type still allows a number. */
function padding(styles: Partial<Styles>, side: 'top' | 'right'): number {
  const pad = styles.cellPadding;
  if (typeof pad === 'number') return pad;
  const value = (pad as Record<string, number> | undefined)?.[side];
  return typeof value === 'number' ? value : 0;
}

/**
 * Draw a quiet green chip behind an "Included" value.
 *
 * Called from willDrawCell so autoTable paints the text over it afterwards.
 * The chip hugs the text rather than filling the row: these cells sit in a
 * money column, and a full-width band would read as a total.
 */
function drawIncludedChip(ctx: Ctx, data: CellHookData) {
  const { doc } = ctx;
  const label = data.cell.text.join(' ').trim();
  if (!label) return;

  const fontSize = data.cell.styles.fontSize || 8;
  ctx.font.set(doc, 'regular');
  doc.setFontSize(fontSize);
  const textWidth = doc.getTextWidth(label);

  const padX = 2.1;
  const height = fontSize * 0.3528 * 1.45 + 1.1;
  // Values are right-aligned, so the chip grows leftwards from the padding.
  const right = data.cell.x + data.cell.width - padding(data.cell.styles, 'right');
  const x = right - textWidth - padX;
  const y = data.cell.y + padding(data.cell.styles, 'top') - 1;

  setColor(doc, 'fill', INCLUDED_CHIP.bg);
  doc.roundedRect(x, y, textWidth + padX * 2, height, 1.6, 1.6, 'F');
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

function costSectionTable(
  section: ComparisonTable['sections'][number],
  table: ComparisonTable,
  inks: VendorInk[]
): TableBuild {
  const kinds = section.rows.map((r) => rowKind(r, section.name));

  return (ctx, fontSize, startY) => ({
    startY,
    head: [['CATEGORY', ...table.vendors.map((v) => v.toUpperCase())]],
    body: section.rows.map((row) => [
      // The stored label carries a "↳" that no sane PDF font has; the row is
      // indented instead, which is what it was trying to convey.
      text(ctx, row.label.replace(/^\s*\u21B3\s*/, '')),
      ...row.values.map((v) => text(ctx, v?.display ?? '')),
    ]) as RowInput[],
    theme: 'plain',
    styles: { ...baseStyles(ctx), fontSize, textColor: BRAND.body },
    headStyles: headStyles(ctx),
    columnStyles: {
      0: { cellWidth: 95 },
      ...Object.fromEntries(table.vendors.map((_, i) => [i + 1, { halign: 'right' as const }])),
    },
    margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
    rowPageBreak: 'avoid',
    didDrawPage: (data) => drawContinued(ctx, section.name, data.pageNumber),
    willDrawCell: (data) => {
      if (data.section !== 'body' || data.column.index === 0) return;
      const value = section.rows[data.row.index]?.values?.[data.column.index - 1];
      if (isIncludedValue(value)) drawIncludedChip(ctx, data);
    },
    didParseCell: (data) => {
      // headStyles wins over columnStyles for head cells, so the money
      // columns need their alignment restored here or the labels sit left
      // of the figures beneath them.
      if (data.section === 'head' && data.column.index > 0) {
        data.cell.styles.halign = 'right';
        // Name each vendor in its own colour, so a reader scanning a column
        // can tell whose figures these are without counting across.
        data.cell.styles.textColor = inks[data.column.index - 1].ink;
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
      } else if (data.column.index > 0 && isIncludedValue(section.rows[data.row.index]?.values?.[data.column.index - 1])) {
        data.cell.styles.textColor = INCLUDED_CHIP.text;
      } else if (kind === 'pepm') {
        data.cell.styles.textColor = BRAND.muted;
        data.cell.styles.fontSize = Math.max(6, fontSize - 0.8);
        if (data.column.index === 0) {
          data.cell.styles.cellPadding = { top: 1.8, right: 3, bottom: 1.8, left: 9 };
        }
      }
    },
    didDrawCell: (data) => {
      if (data.section === 'head') {
        if (data.column.index === 0) {
          drawHeadDivider(ctx, data);
        } else {
          // The vendor's colour carries the rule under its column.
          const { doc } = ctx;
          setColor(doc, 'draw', inks[data.column.index - 1].swatch);
          doc.setLineWidth(1.1);
          const edge = data.cell.y + data.cell.height;
          doc.line(data.cell.x + 1, edge, data.cell.x + data.cell.width, edge);
        }
        return;
      }
      // Tinted and navy rows carry their own edge; a rule would muddy them.
      if (data.section === 'body' && kinds[data.row.index] === 'data') {
        drawRowDivider(ctx, data);
      }
    },
  });
}

/** Height a section heading occupies, matching what sectionHeading advances. */
const HEADING_HEIGHT = 13;

/**
 * Draw the cost tables, keeping each section intact.
 *
 * A section is placed on the current page when it fits there, moved to a fresh
 * page when it does not, and only allowed to break across pages when it will
 * not fit on a page of its own even at the smallest size. Short sections still
 * share a page, so this costs no paper where it is not needed.
 */
function drawCostSections(
  ctx: Ctx,
  table: ComparisonTable,
  inks: VendorInk[],
  startY: number
): number {
  const { doc } = ctx;
  let y = startY;

  for (const section of table.sections) {
    const build = costSectionTable(section, table, inks);

    if (!fitsOnOnePage(ctx, build, FIT_SIZES[0], y + HEADING_HEIGHT)) {
      doc.addPage();
      y = PAGE_TOP;
    }

    const tableY = sectionHeading(ctx, section.name, y, 0);
    y = renderFitted(ctx, build, tableY) + 1;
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
    head: [['METRIC', 'THIS QUOTE', 'PEER BENCHMARK', 'READ']],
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

/**
 * Split a note into a headline and the detail behind it.
 *
 * The notes arrive as flat prose. Where one opens with a short, self-contained
 * sentence — which the generation prompt now asks for — that sentence makes a
 * scannable headline and the rest becomes supporting detail, matching how the
 * Fine Print section reads. Where it does not, the note is left whole as
 * detail rather than being chopped at an arbitrary point.
 */
const MAX_HEADLINE = 110;

export function splitNote(note: string): { headline: string; detail: string } {
  const trimmed = (note || '').trim();
  if (!trimmed) return { headline: '', detail: '' };

  // First sentence end followed by a capital or a quote/dollar opener.
  const match = trimmed.match(/^(.+?[.?!])\s+(?=[A-Z$‘“"'(])/);
  if (match) {
    const headline = match[1].trim();
    const detail = trimmed.slice(match[0].length).trim();
    if (headline.length <= MAX_HEADLINE && detail.length > 0) {
      return { headline, detail };
    }
  }

  return { headline: '', detail: trimmed };
}

function notesTable(title: string, notes: string[]): TableBuild {
  const split = notes.map(splitNote);
  const hasHeadlines = split.some((n) => n.headline);

  return (ctx, fontSize, startY) => ({
    startY,
    body: split.map((n) => {
      if (!hasHeadlines) return ['\u2022', text(ctx, n.detail)];
      // Notes written before the prompt asked for a headline have nothing to
      // bold; running them across both columns beats an empty cell.
      return n.headline
        ? [text(ctx, n.headline), text(ctx, n.detail)]
        : [{ content: text(ctx, n.detail), colSpan: 2 }];
    }) as RowInput[],
    theme: 'plain',
    styles: { ...baseStyles(ctx), fontSize, textColor: BRAND.body },
    columnStyles: hasHeadlines
      ? {
          0: { cellWidth: 82, textColor: BRAND.navy, fontStyle: emphasis(ctx) },
          1: { cellWidth: CONTENT_W - 82 },
        }
      : {
          0: { cellWidth: 5, textColor: BRAND.accent },
          1: { cellWidth: CONTENT_W - 5 },
        },
    margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
    rowPageBreak: 'avoid',
    didDrawPage: (data) => drawContinued(ctx, title, data.pageNumber),
    didDrawCell: (data) => {
      if (data.section === 'body' && hasHeadlines) drawRowDivider(ctx, data);
    },
  });
}

/**
 * A narrative section on its own page. Rendered through autoTable so
 * pagination is handled per item: the original drew these by hand and only
 * checked the cursor before a block, which is how a Next Steps bullet ended up
 * printed across the page footer.
 */
function drawNotes(ctx: Ctx, title: string, notes: string[]): void {
  if (notes.length === 0) return;
  const y = startSectionPage(ctx, title);
  renderFitted(ctx, notesTable(title, notes), y);
}

/**
 * Vendor notes as one table with the vendor named in its own colour, rather
 * than a run of sub-headed blocks. One table means it can be measured and
 * fitted like every other section, and the colour ties each group back to its
 * column in the cost tables.
 */
function vendorNotesTable(
  vendorNotes: Record<string, string[]>,
  vendors: string[],
  inks: VendorInk[]
): { build: TableBuild; rowVendor: number[] } {
  const rows: { vendor: string; vendorIndex: number; headline: string; detail: string; first: boolean }[] = [];

  for (const [vendor, notes] of Object.entries(vendorNotes)) {
    if (notes.length === 0) continue;
    const vendorIndex = vendors.indexOf(vendor);
    notes.forEach((note, i) => {
      const { headline, detail } = splitNote(note);
      rows.push({ vendor, vendorIndex, headline, detail, first: i === 0 });
    });
  }

  const build: TableBuild = (ctx, fontSize, startY) => ({
    startY,
    head: [['VENDOR', 'NOTE', 'DETAIL']],
    body: rows.map((r) =>
      r.headline
        ? [text(ctx, r.first ? r.vendor : ''), text(ctx, r.headline), text(ctx, r.detail)]
        : [
            text(ctx, r.first ? r.vendor : ''),
            { content: text(ctx, r.detail), colSpan: 2 },
          ]
    ) as RowInput[],
    theme: 'plain',
    styles: { ...baseStyles(ctx), fontSize, textColor: BRAND.body },
    headStyles: headStyles(ctx),
    columnStyles: {
      0: { cellWidth: 26, fontStyle: emphasis(ctx) },
      1: { cellWidth: 72, textColor: BRAND.navy, fontStyle: emphasis(ctx) },
      2: { cellWidth: CONTENT_W - 98 },
    },
    margin: { left: MARGIN, right: MARGIN, top: PAGE_TOP + 4, bottom: PAGE_H - CONTENT_BOTTOM },
    rowPageBreak: 'avoid',
    didDrawPage: (data) => drawContinued(ctx, 'Vendor Notes', data.pageNumber),
    didParseCell: (data) => {
      if (data.section !== 'body' || data.column.index !== 0) return;
      const row = rows[data.row.index];
      const ink = row.vendorIndex >= 0 ? inks[row.vendorIndex] : null;
      if (ink) data.cell.styles.textColor = ink.ink;
    },
    didDrawCell: (data) => {
      drawHeadDivider(ctx, data);
      // Rule only where a new vendor starts, so each vendor reads as a block.
      if (data.section !== 'body') return;
      const next = rows[data.row.index + 1];
      if (!next || next.first) drawRowDivider(ctx, data);
    },
  });

  return { build, rowVendor: rows.map((r) => r.vendorIndex) };
}

function drawVendorNotes(
  ctx: Ctx,
  vendorNotes: Record<string, string[]>,
  vendors: string[],
  inks: VendorInk[]
): void {
  const hasAny = Object.values(vendorNotes).some((notes) => notes.length > 0);
  if (!hasAny) return;

  const y = startSectionPage(ctx, 'Vendor Notes');
  const { build } = vendorNotesTable(vendorNotes, vendors, inks);
  renderFitted(ctx, build, y);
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
  clientName?: string,
  /** Vendor name to brand hex, from the Vendor table. */
  vendorColors?: Record<string, string>
): Buffer {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const font = registerInter(doc);
  const isReview = !!review;

  const ctx: Ctx = {
    doc,
    font,
    footerLabel: isReview ? EXPORT_FOOTER : EXPORT_FOOTER_COMPARISON,
  };

  const inks = vendorInks(comparisonData.vendors, vendorColors);

  let y = drawHeader(
    ctx,
    isReview ? 'Proposal Review' : 'Proposal Comparison',
    clientName || projectName,
    comparisonData.normalizedHeadcount
  );

  // Per-vendor cards double as the colour key, so the separate legend is only
  // needed when the cards are not vendor-labelled.
  const strip = summaryStrip(comparisonData, inks);
  y = drawSummaryStrip(ctx, strip, y);
  if (!strip.cards.some((c) => c.ink)) {
    y = drawVendorLegend(ctx, comparisonData.vendors, inks, y);
  }
  drawCostSections(ctx, comparisonData, inks, y);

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
    drawVendorNotes(ctx, vendorNotes, comparisonData.vendors, inks);
    drawNotes(ctx, 'Next Steps', nextSteps);
  }

  drawFooters(ctx);

  return Buffer.from(doc.output('arraybuffer'));
}
