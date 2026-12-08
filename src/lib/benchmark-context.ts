import { ComparisonTable } from '@/types';
import { prisma } from '@/lib/prisma';

/**
 * Market context for a single quote, built from the firm's own completed deals.
 *
 * Two things make a benchmark here trustworthy, and the first version of this
 * had neither:
 *
 * 1. Every metric is normalized by headcount. A 3,000-employee implementation
 *    costs more than a 200-employee one for reasons that have nothing to do
 *    with whether the price is good, so raw totals compare nothing.
 * 2. Peers are chosen, then trimmed. Quotes for the same vendor are the
 *    sharpest comparison; failing that, deals of a similar size. Either way
 *    the tails are cut, because a peer set spanning $0.99 to $319 PEPM is not
 *    a market range, it is a pile of mismatched scopes.
 *
 * The extraction functions are pure and take a ComparisonTable, so they can be
 * tested without a database — and the same extractor runs over the quote under
 * review, which guarantees both sides of a comparison are measured alike.
 */

const SOFTWARE_SECTION = 'Software Fees (Recurring)';
const IMPLEMENTATION_SECTION = 'Implementation Fees (One-Time)';
const TOTALS_SECTION = 'Totals';

/** The handful of numbers worth comparing across deals. */
export interface DealMetrics {
  vendorName: string;
  headcount: number | null;
  /** Recurring software cost per employee per month. */
  effectivePepm: number | null;
  softwareAnnual: number | null;
  implementationTotal: number | null;
  year1Total: number | null;
  threeYearTotal: number | null;
}

export interface BenchmarkPeer extends DealMetrics {
  /** True when this peer deal involves the same vendor as the quote under review. */
  sameVendor: boolean;
}

function sectionSubtotal(table: ComparisonTable, sectionName: string, vi: number): number | null {
  const section = table.sections?.find((s) => s.name === sectionName);
  if (!section) return null;
  const row = section.rows.find((r) => r.isSectionSubtotal || r.isSubtotal);
  const amount = row?.values?.[vi]?.amount;
  return typeof amount === 'number' ? amount : null;
}

function totalsRow(table: ComparisonTable, rowId: string, vi: number): number | null {
  const section = table.sections?.find((s) => s.name === TOTALS_SECTION);
  const amount = section?.rows.find((r) => r.id === rowId)?.values?.[vi]?.amount;
  return typeof amount === 'number' ? amount : null;
}

function storedPepm(table: ComparisonTable, vi: number): number | null {
  const section = table.sections?.find((s) => s.name === SOFTWARE_SECTION);
  const amount = section?.rows.find((r) => r.id === 'effective_pepm')?.values?.[vi]?.amount;
  return typeof amount === 'number' ? amount : null;
}

/** Read one metric set per vendor column out of a stored comparison table. */
export function extractDealMetrics(table: ComparisonTable): DealMetrics[] {
  if (!table?.vendors?.length || !Array.isArray(table.sections)) return [];

  const headcount =
    typeof table.normalizedHeadcount === 'number' && table.normalizedHeadcount > 0
      ? table.normalizedHeadcount
      : null;

  return table.vendors.map((vendorName, vi) => {
    const softwareAnnual = sectionSubtotal(table, SOFTWARE_SECTION, vi);

    // Analyses created before the Effective PEPM row existed can still be
    // compared — derive the rate from the software subtotal instead.
    let effectivePepm = storedPepm(table, vi);
    if (effectivePepm === null && softwareAnnual !== null && headcount) {
      effectivePepm = Math.round((softwareAnnual / 12 / headcount) * 100) / 100;
    }

    return {
      vendorName,
      headcount,
      effectivePepm,
      softwareAnnual,
      implementationTotal: sectionSubtotal(table, IMPLEMENTATION_SECTION, vi),
      year1Total: totalsRow(table, 'year1', vi),
      threeYearTotal: totalsRow(table, 'total3yr', vi),
    };
  });
}

// ─── Size-normalized metrics ─────────────────────────────────────────────────

export type MetricKey =
  | 'software_pepm'
  | 'implementation_per_employee'
  | 'year1_pepm'
  | 'three_year_pepm';

export interface MetricDef {
  key: MetricKey;
  label: string;
  unit: 'pepm' | 'per_employee';
  /** Size-normalized value, or null when the inputs are missing. */
  of: (m: DealMetrics) => number | null;
}

function perEmployee(total: number | null, headcount: number | null): number | null {
  if (total === null || !headcount || total <= 0) return null;
  return Math.round((total / headcount) * 100) / 100;
}

function perEmployeeMonth(
  annualish: number | null,
  headcount: number | null,
  months: number
): number | null {
  if (annualish === null || !headcount || annualish <= 0) return null;
  return Math.round((annualish / headcount / months) * 100) / 100;
}

/**
 * Every metric is per-employee, so a 200-person deal and a 2,000-person deal
 * sit on the same axis. Year 1 and the three-year figure are expressed as
 * all-in PEPM so they read on the same scale as the software rate.
 */
export const METRICS: MetricDef[] = [
  {
    key: 'software_pepm',
    label: 'Software PEPM',
    unit: 'pepm',
    of: (m) => (typeof m.effectivePepm === 'number' && m.effectivePepm > 0 ? m.effectivePepm : null),
  },
  {
    key: 'implementation_per_employee',
    label: 'Implementation per employee',
    unit: 'per_employee',
    of: (m) => perEmployee(m.implementationTotal, m.headcount),
  },
  {
    key: 'year1_pepm',
    label: 'Year 1 all-in PEPM',
    unit: 'pepm',
    of: (m) => perEmployeeMonth(m.year1Total, m.headcount, 12),
  },
  {
    key: 'three_year_pepm',
    label: '3-year all-in PEPM',
    unit: 'pepm',
    of: (m) => perEmployeeMonth(m.threeYearTotal, m.headcount, 36),
  },
];

// ─── Peer selection ──────────────────────────────────────────────────────────

/** How far from the subject's headcount a different vendor still counts. */
const HEADCOUNT_BAND = 0.4;
/** Same-vendor peers are allowed a wider size spread, but not an unlimited one. */
const SAME_VENDOR_MIN_RATIO = 0.25;
const SAME_VENDOR_MAX_RATIO = 4;
/** Enough same-vendor quotes to benchmark against the vendor alone. */
const MIN_VENDOR_PEERS = 3;
/** Below this, a metric is reported as having no usable comparables. */
const MIN_SAMPLE = 3;

function sameVendorAs(peer: DealMetrics, subjectVendors: string[]): boolean {
  return subjectVendors.some((v) => v.toLowerCase().trim() === peer.vendorName.toLowerCase().trim());
}

export function isComparable(
  peer: DealMetrics,
  subjectVendors: string[],
  subjectHeadcount: number | null
): boolean {
  const sameVendor = sameVendorAs(peer, subjectVendors);

  if (!sameVendor) {
    // A different vendor is only informative at a similar company size.
    if (!subjectHeadcount || !peer.headcount) return false;
    const ratio = peer.headcount / subjectHeadcount;
    return ratio >= 1 - HEADCOUNT_BAND && ratio <= 1 + HEADCOUNT_BAND;
  }

  // Same vendor at a wildly different size says little about this quote.
  if (subjectHeadcount && peer.headcount) {
    const ratio = peer.headcount / subjectHeadcount;
    return ratio >= SAME_VENDOR_MIN_RATIO && ratio <= SAME_VENDOR_MAX_RATIO;
  }

  return true;
}

// ─── Summarizing ─────────────────────────────────────────────────────────────

/** Linear-interpolated quantile, the same convention a spreadsheet uses. */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Drop points outside the usual 1.5x interquartile fence.
 *
 * This is what stops a mis-parsed $0.99 PEPM or a $319 outlier from being
 * presented to a client as the edge of the market.
 */
export function trimOutliers(values: number[]): { kept: number[]; dropped: number } {
  if (values.length < 4) return { kept: [...values].sort((a, b) => a - b), dropped: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const p25 = quantile(sorted, 0.25);
  const p75 = quantile(sorted, 0.75);
  const iqr = p75 - p25;
  const low = p25 - 1.5 * iqr;
  const high = p75 + 1.5 * iqr;
  const kept = sorted.filter((v) => v >= low && v <= high);
  return { kept, dropped: sorted.length - kept.length };
}

export type PeerBasis = 'vendor' | 'size';

export interface MetricSummary {
  key: MetricKey;
  metric: string;
  unit: MetricDef['unit'];
  /** Peers contributing after trimming. */
  count: number;
  /** Peers discarded as outliers. */
  dropped: number;
  median: number;
  p25: number;
  p75: number;
}

export interface BenchmarkContext {
  peers: BenchmarkPeer[];
  summaries: MetricSummary[];
  basis: PeerBasis;
  /** Plain description of the peer set, e.g. "6 UKG quotes". */
  basisLabel: string;
  sameVendorCount: number;
  subjectHeadcount: number | null;
}

function summarize(def: MetricDef, peers: DealMetrics[]): MetricSummary | null {
  const raw = peers
    .map((p) => def.of(p))
    .filter((v): v is number => typeof v === 'number' && v > 0);

  const { kept, dropped } = trimOutliers(raw);
  if (kept.length < MIN_SAMPLE) return null;

  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    key: def.key,
    metric: def.label,
    unit: def.unit,
    count: kept.length,
    dropped,
    median: round(quantile(kept, 0.5)),
    p25: round(quantile(kept, 0.25)),
    p75: round(quantile(kept, 0.75)),
  };
}

function headcountRange(peers: DealMetrics[]): string {
  const counts = peers
    .map((p) => p.headcount)
    .filter((h): h is number => typeof h === 'number')
    .sort((a, b) => a - b);
  if (counts.length === 0) return 'mixed sizes';
  const lo = counts[0];
  const hi = counts[counts.length - 1];
  return lo === hi
    ? `${lo.toLocaleString('en-US')} employees`
    : `${lo.toLocaleString('en-US')}–${hi.toLocaleString('en-US')} employees`;
}

export function buildBenchmarkContext(
  allPeers: DealMetrics[],
  subjectVendors: string[],
  subjectHeadcount: number | null
): BenchmarkContext {
  const comparable: BenchmarkPeer[] = allPeers
    .filter((p) => isComparable(p, subjectVendors, subjectHeadcount))
    .map((p) => ({ ...p, sameVendor: sameVendorAs(p, subjectVendors) }));

  const sameVendorPeers = comparable.filter((p) => p.sameVendor);

  // Quotes for the same vendor are the sharpest comparison available; fall
  // back to similar-sized deals only when there are too few of them.
  const useVendorBasis = sameVendorPeers.length >= MIN_VENDOR_PEERS;
  const peers = useVendorBasis ? sameVendorPeers : comparable;
  const basis: PeerBasis = useVendorBasis ? 'vendor' : 'size';

  const basisLabel = useVendorBasis
    ? `${peers.length} past ${subjectVendors[0] || 'same-vendor'} quote${peers.length === 1 ? '' : 's'}`
    : `${peers.length} deal${peers.length === 1 ? '' : 's'} at ${headcountRange(peers)}`;

  const summaries = METRICS.map((def) => summarize(def, peers)).filter(
    (s): s is MetricSummary => s !== null
  );

  return {
    peers,
    summaries,
    basis,
    basisLabel,
    sameVendorCount: sameVendorPeers.length,
    subjectHeadcount,
  };
}

// ─── Verdicts and formatting ─────────────────────────────────────────────────

export type Verdict = 'above_market' | 'in_range' | 'below_market' | 'no_data';

/** How far either side of the median still counts as the going rate. */
const IN_RANGE_TOLERANCE = 0.1;

export function verdictFor(subjectValue: number | null, summary: MetricSummary | null): Verdict {
  if (summary === null || subjectValue === null || subjectValue <= 0) return 'no_data';
  if (summary.median <= 0) return 'no_data';
  const ratio = subjectValue / summary.median;
  if (ratio > 1 + IN_RANGE_TOLERANCE) return 'above_market';
  if (ratio < 1 - IN_RANGE_TOLERANCE) return 'below_market';
  return 'in_range';
}

export function formatMetricValue(value: number, unit: MetricDef['unit']): string {
  if (unit === 'pepm') return `$${value.toFixed(2)}`;
  // Per-employee one-off costs are dollars, not rates.
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

/** The peer figure as the PDF should show it: a median and a typical band. */
export function formatSummary(summary: MetricSummary): string {
  const fmt = (v: number) => formatMetricValue(v, summary.unit);
  return `median ${fmt(summary.median)} · typical ${fmt(summary.p25)}–${fmt(summary.p75)}`;
}

/** Render the context as a prompt block, or '' when there is nothing to say. */
export function formatBenchmarkContext(context: BenchmarkContext): string {
  if (context.peers.length === 0 || context.summaries.length === 0) return '';

  const lines: string[] = [
    'BENCHMARK DATA FROM THE ADVISORY FIRM’S COMPLETED DEALS:',
    `Peer set: ${context.basisLabel}.` +
      (context.basis === 'vendor'
        ? ' These are quotes from this same vendor, which is the sharpest comparison available.'
        : ' Too few past quotes exist for this vendor, so the comparison is against deals of a similar size.'),
    'Every figure below is per employee, so company size is already accounted for. Do NOT compare raw totals.',
  ];

  for (const s of context.summaries) {
    const fmt = (v: number) => formatMetricValue(v, s.unit);
    lines.push(
      `- ${s.metric}: median ${fmt(s.median)}, typical range ${fmt(s.p25)}–${fmt(s.p75)} (n=${s.count}` +
        (s.dropped > 0 ? `, ${s.dropped} outlier${s.dropped === 1 ? '' : 's'} excluded)` : ')')
    );
  }

  return lines.join('\n');
}

/**
 * Load comparable deals from completed analyses in the database.
 *
 * Reads the latest analysis of every completed project except the one being
 * reviewed. Returns an empty context when the firm has no history yet, which
 * is the normal state for a new install.
 */
export async function loadBenchmarkContext(params: {
  subjectVendors: string[];
  subjectHeadcount: number | null;
  excludeProjectId: string;
}): Promise<BenchmarkContext> {
  const { subjectVendors, subjectHeadcount, excludeProjectId } = params;

  try {
    const projects = await prisma.project.findMany({
      where: { status: 'complete', id: { not: excludeProjectId } },
      select: {
        analyses: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { comparisonData: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });

    const allPeers: DealMetrics[] = [];
    for (const project of projects) {
      const raw = project.analyses[0]?.comparisonData;
      if (!raw) continue;
      try {
        allPeers.push(...extractDealMetrics(JSON.parse(raw) as ComparisonTable));
      } catch {
        // A single unreadable analysis shouldn't sink the benchmark set.
        continue;
      }
    }

    return buildBenchmarkContext(allPeers, subjectVendors, subjectHeadcount);
  } catch (error) {
    // Benchmarks are a bonus layer; never fail a review because they're absent.
    console.error('[benchmarks] Could not load benchmark context:', error);
    return {
      peers: [],
      summaries: [],
      basis: 'size',
      basisLabel: 'no comparable deals',
      sameVendorCount: 0,
      subjectHeadcount,
    };
  }
}
