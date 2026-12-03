import { ComparisonTable } from '@/types';
import { prisma } from '@/lib/prisma';

/**
 * Pulls market context out of completed analyses so a single quote can be
 * measured against something. Without a second vendor on the table, the
 * advisor's own back catalogue is the only honest reference point available.
 *
 * The extraction functions here are pure and take a ComparisonTable, so they
 * can be tested without a database.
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

/** How far from the subject's headcount a peer deal still counts as comparable. */
const HEADCOUNT_BAND = 0.4;

export function isComparable(
  peer: DealMetrics,
  subjectVendors: string[],
  subjectHeadcount: number | null
): boolean {
  const sameVendor = subjectVendors.some(
    (v) => v.toLowerCase().trim() === peer.vendorName.toLowerCase().trim()
  );

  // A different vendor is only informative at a similar company size.
  if (!sameVendor) {
    if (!subjectHeadcount || !peer.headcount) return false;
    const ratio = peer.headcount / subjectHeadcount;
    return ratio >= 1 - HEADCOUNT_BAND && ratio <= 1 + HEADCOUNT_BAND;
  }

  // Same vendor at a wildly different size says little about this quote.
  if (subjectHeadcount && peer.headcount) {
    const ratio = peer.headcount / subjectHeadcount;
    return ratio >= 0.25 && ratio <= 4;
  }

  return true;
}

export interface MetricSummary {
  metric: string;
  unit: 'currency' | 'pepm';
  count: number;
  min: number;
  median: number;
  max: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function summarize(
  metric: string,
  unit: MetricSummary['unit'],
  values: (number | null)[]
): MetricSummary | null {
  const present = values.filter((v): v is number => typeof v === 'number' && v > 0);
  if (present.length === 0) return null;
  return {
    metric,
    unit,
    count: present.length,
    min: Math.min(...present),
    median: Math.round(median(present) * 100) / 100,
    max: Math.max(...present),
  };
}

export interface BenchmarkContext {
  peers: BenchmarkPeer[];
  summaries: MetricSummary[];
  /** Peer count for the same vendor, which the AI should weigh most heavily. */
  sameVendorCount: number;
}

export function buildBenchmarkContext(
  allPeers: DealMetrics[],
  subjectVendors: string[],
  subjectHeadcount: number | null
): BenchmarkContext {
  const peers: BenchmarkPeer[] = allPeers
    .filter((p) => isComparable(p, subjectVendors, subjectHeadcount))
    .map((p) => ({
      ...p,
      sameVendor: subjectVendors.some(
        (v) => v.toLowerCase().trim() === p.vendorName.toLowerCase().trim()
      ),
    }));

  const summaries = [
    summarize('Effective PEPM', 'pepm', peers.map((p) => p.effectivePepm)),
    summarize('Annual software fees', 'currency', peers.map((p) => p.softwareAnnual)),
    summarize('Implementation (one-time)', 'currency', peers.map((p) => p.implementationTotal)),
    summarize('Year 1 total', 'currency', peers.map((p) => p.year1Total)),
    summarize('3-year total', 'currency', peers.map((p) => p.threeYearTotal)),
  ].filter((s): s is MetricSummary => s !== null);

  return {
    peers,
    summaries,
    sameVendorCount: peers.filter((p) => p.sameVendor).length,
  };
}

function money(value: number): string {
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function rate(value: number): string {
  return `$${value.toFixed(2)}`;
}

/** Render the context as a prompt block, or '' when there is nothing to say. */
export function formatBenchmarkContext(context: BenchmarkContext): string {
  if (context.peers.length === 0 || context.summaries.length === 0) return '';

  const lines: string[] = [
    'BENCHMARK DATA FROM THE ADVISORY FIRM’S COMPLETED DEALS:',
    `Based on ${context.peers.length} comparable vendor quote(s) from past projects` +
      (context.sameVendorCount > 0
        ? `, ${context.sameVendorCount} of them for this same vendor.`
        : ' (no past deals with this specific vendor).'),
  ];

  for (const s of context.summaries) {
    const fmt = s.unit === 'pepm' ? rate : money;
    lines.push(
      `- ${s.metric}: median ${fmt(s.median)}, range ${fmt(s.min)}–${fmt(s.max)} (n=${s.count})`
    );
  }

  lines.push(
    'Headcounts in this peer set: ' +
      (context.peers
        .map((p) => p.headcount)
        .filter((h): h is number => typeof h === 'number')
        .sort((a, b) => a - b)
        .join(', ') || 'not recorded')
  );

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
    return { peers: [], summaries: [], sameVendorCount: 0 };
  }
}
