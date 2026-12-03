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
  buildBenchmarkContext,
  extractDealMetrics,
  formatBenchmarkContext,
  isComparable,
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

describe('buildBenchmarkContext', () => {
  const peers: DealMetrics[] = [
    { vendorName: 'ADP', headcount: 480, effectivePepm: 9, softwareAnnual: 51840, implementationTotal: 18000, year1Total: 69840, threeYearTotal: 173520 },
    { vendorName: 'ADP', headcount: 520, effectivePepm: 11, softwareAnnual: 68640, implementationTotal: 22000, year1Total: 90640, threeYearTotal: 227920 },
    { vendorName: 'Rippling', headcount: 500, effectivePepm: 13, softwareAnnual: 78000, implementationTotal: 25000, year1Total: 103000, threeYearTotal: 259000 },
    // Too far from 500 employees and a different vendor — should be excluded.
    { vendorName: 'Gusto', headcount: 90, effectivePepm: 20, softwareAnnual: 21600, implementationTotal: 5000, year1Total: 26600, threeYearTotal: 69800 },
  ];

  it('keeps comparable peers and flags same-vendor ones', () => {
    const context = buildBenchmarkContext(peers, ['ADP'], 500);
    expect(context.peers).toHaveLength(3);
    expect(context.peers.map((p) => p.vendorName)).not.toContain('Gusto');
    expect(context.sameVendorCount).toBe(2);
  });

  it('summarizes each metric with a median and a range', () => {
    const context = buildBenchmarkContext(peers, ['ADP'], 500);
    const pepm = context.summaries.find((s) => s.metric === 'Effective PEPM');
    expect(pepm).toMatchObject({ count: 3, min: 9, median: 11, max: 13, unit: 'pepm' });

    const year1 = context.summaries.find((s) => s.metric === 'Year 1 total');
    expect(year1?.count).toBe(3);
    expect(year1?.min).toBe(69840);
    expect(year1?.max).toBe(103000);
  });

  it('drops metrics that no peer reported instead of summarizing zeroes', () => {
    const sparse: DealMetrics[] = [
      { vendorName: 'ADP', headcount: 500, effectivePepm: 10, softwareAnnual: 60000, implementationTotal: null, year1Total: null, threeYearTotal: null },
    ];
    const context = buildBenchmarkContext(sparse, ['ADP'], 500);
    expect(context.summaries.map((s) => s.metric)).toEqual([
      'Effective PEPM',
      'Annual software fees',
    ]);
  });

  it('returns an empty context when nothing is comparable', () => {
    const context = buildBenchmarkContext(peers, ['Workday'], null);
    expect(context.peers).toEqual([]);
    expect(context.summaries).toEqual([]);
    expect(context.sameVendorCount).toBe(0);
  });
});

describe('formatBenchmarkContext', () => {
  it('renders a prompt block naming the peer count and same-vendor count', () => {
    const context = buildBenchmarkContext(
      [
        { vendorName: 'ADP', headcount: 480, effectivePepm: 9, softwareAnnual: 51840, implementationTotal: 18000, year1Total: 69840, threeYearTotal: 173520 },
        { vendorName: 'ADP', headcount: 520, effectivePepm: 11, softwareAnnual: 68640, implementationTotal: 22000, year1Total: 90640, threeYearTotal: 227920 },
      ],
      ['ADP'],
      500
    );

    const text = formatBenchmarkContext(context);
    expect(text).toContain('2 comparable vendor quote(s)');
    expect(text).toContain('2 of them for this same vendor');
    expect(text).toContain('Effective PEPM: median $10.00, range $9.00–$11.00 (n=2)');
    expect(text).toContain('480, 520');
  });

  it('returns an empty string when there is nothing to compare, so the prompt omits the block', () => {
    expect(formatBenchmarkContext({ peers: [], summaries: [], sameVendorCount: 0 })).toBe('');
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
