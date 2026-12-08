/**
 * Tests for standalone-review mode: the vendor-count gate that replaces the
 * old hard "2 or more vendors" rule, and the benchmark extraction that gives a
 * single quote something to be measured against.
 */

import { describe, it, expect } from 'vitest';
import { ComparisonTable, TableSection, VendorValue } from '@/types';
import { modeConfig, normalizeProjectType, vendorCountError } from '@/lib/project-mode';
import { recalculateTable } from '@/lib/recalculate';
import {
  METRICS,
  buildBenchmarkContext,
  extractDealMetrics,
  formatBenchmarkContext,
  isComparable,
  trimOutliers,
  verdictFor,
  type DealMetrics,
} from '@/lib/benchmark-context';

// ─── Fixtures ────────────────────────────────────────────────────────────────

function cell(amount: number | null, display?: string): VendorValue {
  return {
    amount,
    display: display ?? (amount === null ? 'To be confirmed' : `$${amount.toLocaleString('en-US')}`),
    note: null,
    citation: null,
    isConfirmed: amount !== null,
  };
}

function makeTable(overrides: {
  vendors?: string[];
  headcount?: number;
  software?: number[];
  pepm?: number[] | null;
  implementation?: number[];
  year1?: number[];
  total3yr?: number[];
}): ComparisonTable {
  const vendors = overrides.vendors ?? ['Vendor A'];
  const sections: TableSection[] = [];

  const softwareRows = [
    { id: 'core_hr', label: 'Core HR', values: (overrides.software ?? [60000]).map((v) => cell(v)) },
  ];
  if (overrides.pepm !== null) {
    softwareRows.push({
      id: 'sw_section_subtotal',
      label: 'Software Subtotal',
      values: (overrides.software ?? [60000]).map((v) => cell(v)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    (softwareRows[1] as unknown as { isSectionSubtotal: boolean }).isSectionSubtotal = true;
    if (overrides.pepm) {
      softwareRows.push({
        id: 'effective_pepm',
        label: 'Effective PEPM',
        values: overrides.pepm.map((v) => cell(v)),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
    }
  }
  sections.push({ name: 'Software Fees (Recurring)', rows: softwareRows });

  sections.push({
    name: 'Implementation Fees (One-Time)',
    rows: [
      {
        id: 'impl_section_subtotal',
        label: 'Implementation Subtotal',
        values: (overrides.implementation ?? [20000]).map((v) => cell(v)),
        isSectionSubtotal: true,
      },
    ],
  });

  sections.push({
    name: 'Totals',
    rows: [
      {
        id: 'year1',
        label: 'Year 1 Total',
        values: (overrides.year1 ?? [80000]).map((v) => cell(v)),
        isSubtotal: true,
      },
      {
        id: 'total3yr',
        label: '3-Year Total',
        values: (overrides.total3yr ?? [200000]).map((v) => cell(v)),
        isSubtotal: true,
      },
    ],
  });

  return {
    vendors,
    normalizedHeadcount: overrides.headcount ?? 500,
    sections,
  };
}

// ─── Mode config ─────────────────────────────────────────────────────────────

describe('normalizeProjectType', () => {
  it('passes through known modes', () => {
    expect(normalizeProjectType('standalone')).toBe('standalone');
    expect(normalizeProjectType('vs_incumbent')).toBe('vs_incumbent');
    expect(normalizeProjectType('comparison')).toBe('comparison');
  });

  it('defaults anything unknown to comparison, so existing projects are unaffected', () => {
    expect(normalizeProjectType(null)).toBe('comparison');
    expect(normalizeProjectType(undefined)).toBe('comparison');
    expect(normalizeProjectType('')).toBe('comparison');
    expect(normalizeProjectType('nonsense')).toBe('comparison');
  });
});

describe('vendorCountError', () => {
  it('keeps the original two-vendor rule for comparison projects', () => {
    expect(vendorCountError('comparison', 0)).toMatch(/At least 2 vendors/);
    expect(vendorCountError('comparison', 1)).toMatch(/At least 2 vendors/);
    expect(vendorCountError('comparison', 2)).toBeNull();
    expect(vendorCountError('comparison', 5)).toBeNull();
  });

  it('treats a missing project type as a comparison', () => {
    expect(vendorCountError(null, 1)).toMatch(/At least 2 vendors/);
    expect(vendorCountError(null, 2)).toBeNull();
  });

  it('lets a standalone project analyze exactly one vendor', () => {
    expect(vendorCountError('standalone', 1)).toBeNull();
  });

  it('asks a standalone project for a document when it has none', () => {
    expect(vendorCountError('standalone', 0)).toMatch(/at least one document/i);
  });

  it('rejects a second vendor in a standalone project and says how to fix it', () => {
    const error = vendorCountError('standalone', 2);
    expect(error).toBeTruthy();
    expect(error).toMatch(/single vendor/i);
    expect(error).toMatch(/comparison project/i);
  });

  it('requires a baseline plus a proposal for vs-incumbent', () => {
    expect(vendorCountError('vs_incumbent', 1)).toMatch(/invoices or agreement/i);
    expect(vendorCountError('vs_incumbent', 2)).toBeNull();
  });
});

describe('modeConfig', () => {
  it('gives standalone its own table heading and upload hint', () => {
    const standalone = modeConfig('standalone');
    expect(standalone.tableHeading).toBe('Cost Breakdown');
    expect(standalone.maxVendors).toBe(1);

    const comparison = modeConfig('comparison');
    expect(comparison.tableHeading).toBe('Side-by-Side Comparison');
    expect(comparison.maxVendors).toBeNull();
  });
});

// ─── Benchmark extraction ────────────────────────────────────────────────────

describe('extractDealMetrics', () => {
  it('reads one metric set per vendor column', () => {
    const table = makeTable({
      vendors: ['ADP', 'Dayforce'],
      headcount: 500,
      software: [60000, 72000],
      pepm: [10, 12],
      implementation: [20000, 35000],
      year1: [80000, 107000],
      total3yr: [200000, 251000],
    });

    const metrics = extractDealMetrics(table);
    expect(metrics).toHaveLength(2);
    expect(metrics[0]).toMatchObject({
      vendorName: 'ADP',
      headcount: 500,
      effectivePepm: 10,
      softwareAnnual: 60000,
      implementationTotal: 20000,
      year1Total: 80000,
      threeYearTotal: 200000,
    });
    expect(metrics[1].vendorName).toBe('Dayforce');
    expect(metrics[1].effectivePepm).toBe(12);
  });

  it('derives PEPM from the software subtotal when the row is absent', () => {
    // Analyses created before the Effective PEPM row existed are still usable.
    const table = makeTable({ headcount: 500, software: [60000], pepm: undefined });
    const [metrics] = extractDealMetrics(table);
    expect(metrics.effectivePepm).toBe(10); // 60000 / 12 / 500
  });

  it('returns null metrics rather than guessing when data is missing', () => {
    const table: ComparisonTable = {
      vendors: ['Mystery Co'],
      normalizedHeadcount: 0,
      sections: [],
    };
    const [metrics] = extractDealMetrics(table);
    expect(metrics.headcount).toBeNull();
    expect(metrics.effectivePepm).toBeNull();
    expect(metrics.year1Total).toBeNull();
  });

  it('survives a table with no vendors or sections', () => {
    expect(extractDealMetrics({ vendors: [], normalizedHeadcount: 0, sections: [] })).toEqual([]);
    expect(
      extractDealMetrics({ vendors: ['A'] } as unknown as ComparisonTable)
    ).toEqual([]);
  });
});

describe('isComparable', () => {
  const peer = (vendorName: string, headcount: number | null): DealMetrics => ({
    vendorName,
    headcount,
    effectivePepm: 10,
    softwareAnnual: 60000,
    implementationTotal: 20000,
    year1Total: 80000,
    threeYearTotal: 200000,
  });

  it('accepts the same vendor across a wide size range', () => {
    expect(isComparable(peer('ADP', 300), ['ADP'], 500)).toBe(true);
    expect(isComparable(peer('ADP', 1500), ['ADP'], 500)).toBe(true);
  });

  it('rejects the same vendor at a wildly different size', () => {
    expect(isComparable(peer('ADP', 20), ['ADP'], 500)).toBe(false);
    expect(isComparable(peer('ADP', 5000), ['ADP'], 500)).toBe(false);
  });

  it('matches vendor names case- and whitespace-insensitively', () => {
    expect(isComparable(peer('  adp ', 500), ['ADP'], 500)).toBe(true);
  });

  it('accepts a different vendor only at a similar headcount', () => {
    expect(isComparable(peer('Rippling', 500), ['ADP'], 500)).toBe(true);
    expect(isComparable(peer('Rippling', 650), ['ADP'], 500)).toBe(true);
    expect(isComparable(peer('Rippling', 900), ['ADP'], 500)).toBe(false);
  });

  it('excludes a different vendor when either headcount is unknown', () => {
    expect(isComparable(peer('Rippling', null), ['ADP'], 500)).toBe(false);
    expect(isComparable(peer('Rippling', 500), ['ADP'], null)).toBe(false);
  });
});

// ─── Size normalization ──────────────────────────────────────────────────────

describe('size-normalized metrics', () => {
  const deal = (headcount: number, impl: number, year1: number, threeYear: number): DealMetrics => ({
    vendorName: 'ADP',
    headcount,
    effectivePepm: 10,
    softwareAnnual: 60000,
    implementationTotal: impl,
    year1Total: year1,
    threeYearTotal: threeYear,
  });

  const metric = (key: string) => METRICS.find((m) => m.key === key)!;

  it('puts implementation on a per-employee basis', () => {
    // A bigger company paying more in total is not paying more per head.
    const small = metric('implementation_per_employee').of(deal(200, 20000, 80000, 200000));
    const large = metric('implementation_per_employee').of(deal(2000, 200000, 800000, 2000000));
    expect(small).toBe(100);
    expect(large).toBe(100);
  });

  it('expresses Year 1 and three-year totals as all-in PEPM', () => {
    const d = deal(500, 20000, 90000, 240000);
    expect(metric('year1_pepm').of(d)).toBe(15); // 90,000 / 500 / 12
    expect(metric('three_year_pepm').of(d)).toBeCloseTo(13.33, 2); // 240,000 / 500 / 36
  });

  it('returns null rather than dividing by a missing headcount', () => {
    const d = { ...deal(500, 20000, 90000, 240000), headcount: null };
    expect(metric('implementation_per_employee').of(d)).toBeNull();
    expect(metric('year1_pepm').of(d)).toBeNull();
    expect(metric('three_year_pepm').of(d)).toBeNull();
  });
});

// ─── Outlier trimming ────────────────────────────────────────────────────────

describe('trimOutliers', () => {
  it('drops the far tails that made the old range absurd', () => {
    // The $0.99 and $319.24 that showed up as the edges of "the market".
    const values = [0.99, 24, 26, 27, 28, 29, 30, 31, 33, 319.24];
    const { kept, dropped } = trimOutliers(values);
    expect(kept).not.toContain(0.99);
    expect(kept).not.toContain(319.24);
    expect(dropped).toBe(2);
    expect(kept[0]).toBeGreaterThan(20);
  });

  it('leaves a tight set untouched', () => {
    const values = [26, 27, 28, 29, 30];
    expect(trimOutliers(values).dropped).toBe(0);
  });

  it('does not trim a sample too small to judge', () => {
    const { kept, dropped } = trimOutliers([1, 500, 3]);
    expect(dropped).toBe(0);
    expect(kept).toEqual([1, 3, 500]);
  });
});

// ─── Peer selection ──────────────────────────────────────────────────────────

function peer(vendorName: string, headcount: number, pepm: number): DealMetrics {
  return {
    vendorName,
    headcount,
    effectivePepm: pepm,
    softwareAnnual: pepm * headcount * 12,
    implementationTotal: headcount * 50,
    year1Total: pepm * headcount * 12 + headcount * 50,
    threeYearTotal: pepm * headcount * 36 + headcount * 50,
  };
}

describe('buildBenchmarkContext', () => {
  it('prefers same-vendor quotes once there are enough of them', () => {
    const peers = [
      peer('ADP', 480, 9),
      peer('ADP', 520, 11),
      peer('ADP', 1400, 10),
      peer('Rippling', 500, 13),
      peer('Gusto', 510, 15),
    ];
    const context = buildBenchmarkContext(peers, ['ADP'], 500);

    expect(context.basis).toBe('vendor');
    expect(context.peers).toHaveLength(3);
    expect(context.peers.every((p) => p.vendorName === 'ADP')).toBe(true);
    expect(context.basisLabel).toContain('ADP');
  });

  it('falls back to similar-sized deals when the vendor is new to the firm', () => {
    const peers = [peer('ADP', 480, 9), peer('Rippling', 500, 13), peer('Gusto', 510, 15)];
    const context = buildBenchmarkContext(peers, ['Workday'], 500);

    expect(context.basis).toBe('size');
    expect(context.peers).toHaveLength(3);
    expect(context.basisLabel).toMatch(/employees/);
  });

  it('excludes a same-vendor deal at a wildly different scale', () => {
    const peers = [peer('ADP', 480, 9), peer('ADP', 520, 11), peer('ADP', 40, 30)];
    const context = buildBenchmarkContext(peers, ['ADP'], 500);
    expect(context.peers.map((p) => p.headcount)).not.toContain(40);
  });

  it('reports a median with a typical band rather than a min and max', () => {
    const peers = [8, 9, 10, 11, 12, 13].map((pepm, i) => peer('ADP', 480 + i * 10, pepm));
    const context = buildBenchmarkContext(peers, ['ADP'], 500);
    const software = context.summaries.find((s) => s.key === 'software_pepm')!;

    expect(software.median).toBeCloseTo(10.5, 2);
    expect(software.p25).toBeLessThan(software.median);
    expect(software.p75).toBeGreaterThan(software.median);
    expect(software).not.toHaveProperty('min');
    expect(software).not.toHaveProperty('max');
  });

  it('withholds a metric with too few comparables to mean anything', () => {
    const peers = [peer('ADP', 500, 10), peer('ADP', 505, 11)];
    const context = buildBenchmarkContext(peers, ['ADP'], 500);
    // Two peers is not a market; the basis falls back and nothing is reported.
    expect(context.summaries).toEqual([]);
  });

  it('returns an empty context when nothing is comparable', () => {
    const peers = [peer('ADP', 90, 20), peer('Gusto', 80, 22)];
    const context = buildBenchmarkContext(peers, ['Workday'], 500);
    expect(context.peers).toEqual([]);
    expect(context.summaries).toEqual([]);
  });
});

// ─── Verdicts ────────────────────────────────────────────────────────────────

describe('verdictFor', () => {
  const summary = {
    key: 'software_pepm' as const,
    metric: 'Software PEPM',
    unit: 'pepm' as const,
    count: 6,
    dropped: 0,
    median: 10,
    p25: 9,
    p75: 11,
  };

  it('calls a quote near the median in range', () => {
    expect(verdictFor(10, summary)).toBe('in_range');
    expect(verdictFor(10.9, summary)).toBe('in_range');
    expect(verdictFor(9.1, summary)).toBe('in_range');
  });

  it('flags a quote meaningfully above or below the median', () => {
    expect(verdictFor(12, summary)).toBe('above_market');
    expect(verdictFor(8, summary)).toBe('below_market');
  });

  it('reports no data rather than guessing', () => {
    expect(verdictFor(null, summary)).toBe('no_data');
    expect(verdictFor(10, null)).toBe('no_data');
    expect(verdictFor(0, summary)).toBe('no_data');
  });
});

// ─── Prompt block ────────────────────────────────────────────────────────────

describe('formatBenchmarkContext', () => {
  it('names the peer basis and states that figures are per employee', () => {
    const peers = [8, 9, 10, 11, 12, 13].map((pepm, i) => peer('ADP', 480 + i * 10, pepm));
    const text = formatBenchmarkContext(buildBenchmarkContext(peers, ['ADP'], 500));

    expect(text).toContain('ADP');
    expect(text).toMatch(/per employee/i);
    expect(text).toContain('Software PEPM: median');
    expect(text).toContain('typical range');
    // The old format quoted an unusable min-to-max span.
    expect(text).not.toMatch(/range \$0\.\d\d–/);
  });

  it('returns an empty string when there is nothing to compare, so the prompt omits the block', () => {
    const empty = buildBenchmarkContext([], ['ADP'], 500);
    expect(formatBenchmarkContext(empty)).toBe('');
  });
});

// ─── The one-column table ────────────────────────────────────────────────────

describe('recalculateTable with a single vendor', () => {
  // Standalone mode reuses the comparison table with one column. If the
  // recalculation engine didn't handle that, every standalone total would be
  // wrong — so pin the behaviour down here.
  it('computes subtotals, effective PEPM and three-year totals', () => {
    const table: ComparisonTable = {
      vendors: ['ADP'],
      normalizedHeadcount: 500,
      sections: [
        {
          name: 'Software Fees (Recurring)',
          rows: [
            { id: 'core_hr', label: 'Core HR', values: [cell(42000)] },
            { id: 'payroll', label: 'Payroll', values: [cell(18000)] },
          ],
        },
        {
          name: 'Implementation Fees (One-Time)',
          rows: [{ id: 'impl_base', label: 'Base Implementation', values: [cell(20000)] }],
        },
        {
          name: 'Service Fees (Recurring)',
          rows: [{ id: 'tax_filing', label: 'Year-End Tax Filing', values: [cell(6000)] }],
        },
        {
          name: 'Discounts',
          rows: [
            {
              id: 'discount_adp_1',
              label: 'First Year Discount',
              values: [cell(-5000, '-$5,000')],
              isDiscount: true,
            },
          ],
        },
        {
          name: 'Totals',
          rows: [
            { id: 'year1_before_discounts', label: 'Year 1 (Before Discounts)', values: [cell(0)], isSubtotal: true },
            { id: 'year1_discounts', label: 'Year 1 Discounts', values: [cell(0)], isDiscount: true },
            { id: 'year1', label: 'Year 1 Total', values: [cell(0)], isSubtotal: true },
            { id: 'year2', label: 'Year 2 Total', values: [cell(0)], isSubtotal: true },
            { id: 'year3', label: 'Year 3 Total', values: [cell(0)], isSubtotal: true },
            { id: 'total3yr', label: '3-Year Total', values: [cell(0)], isSubtotal: true },
          ],
        },
      ],
    };

    const result = recalculateTable(table, {}, {});
    const amountOf = (sectionName: string, rowId: string) =>
      result.sections
        .find((s) => s.name === sectionName)
        ?.rows.find((r) => r.id === rowId)
        ?.values[0]?.amount;

    // Software subtotal is inserted and summed: 42,000 + 18,000.
    expect(amountOf('Software Fees (Recurring)', 'sw_section_subtotal')).toBe(60000);
    // 60,000 / 12 / 500 employees.
    expect(amountOf('Software Fees (Recurring)', 'effective_pepm')).toBe(10);

    // Year 1 = software 60,000 + implementation 20,000 + services 6,000.
    expect(amountOf('Totals', 'year1_before_discounts')).toBe(86000);
    expect(amountOf('Totals', 'year1_discounts')).toBe(-5000);
    expect(amountOf('Totals', 'year1')).toBe(81000);

    // Year 2 and 3 drop implementation and the first-year-only discount.
    expect(amountOf('Totals', 'year2')).toBe(66000);
    expect(amountOf('Totals', 'year3')).toBe(66000);
    expect(amountOf('Totals', 'total3yr')).toBe(213000);
  });

  it('extracts benchmark metrics from its own recalculated output', () => {
    // The round trip that matters: a standalone analysis saved today should be
    // readable as a benchmark peer by the next standalone review.
    const recalculated = recalculateTable(
      {
        vendors: ['ADP'],
        normalizedHeadcount: 500,
        sections: [
          {
            name: 'Software Fees (Recurring)',
            rows: [{ id: 'core_hr', label: 'Core HR', values: [cell(60000)] }],
          },
          {
            name: 'Implementation Fees (One-Time)',
            rows: [{ id: 'impl_base', label: 'Base Implementation', values: [cell(20000)] }],
          },
          {
            name: 'Totals',
            rows: [
              { id: 'year1', label: 'Year 1 Total', values: [cell(0)], isSubtotal: true },
              { id: 'total3yr', label: '3-Year Total', values: [cell(0)], isSubtotal: true },
            ],
          },
        ],
      },
      {},
      {}
    );

    const [metrics] = extractDealMetrics(recalculated);
    expect(metrics.vendorName).toBe('ADP');
    expect(metrics.headcount).toBe(500);
    expect(metrics.effectivePepm).toBe(10);
    expect(metrics.softwareAnnual).toBe(60000);
    expect(metrics.implementationTotal).toBe(20000);
    expect(metrics.year1Total).toBe(80000);
    expect(metrics.threeYearTotal).toBe(200000);
  });
});
