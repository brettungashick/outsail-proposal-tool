/**
 * Tests for vs-incumbent mode: the delta rows the advisor's savings story
 * rests on, the renewal uplift that stops "staying put" looking free, and the
 * gate that refuses to analyze without a flagged baseline.
 */

import { describe, it, expect } from 'vitest';
import { ComparisonTable, TableRow, VendorValue } from '@/types';
import { recalculateTable } from '@/lib/recalculate';
import { incumbentError } from '@/lib/project-mode';
import { documentKindOf, mergedDocumentKind } from '@/lib/document-kind';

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

/** Already-implemented cells contribute nothing, like any other N/A cell. */
function alreadyImplemented(): VendorValue {
  return {
    amount: null,
    display: 'Already implemented',
    status: 'na',
    note: 'Paid under the existing contract — not a forward cost',
    citation: null,
    isConfirmed: true,
  };
}

/**
 * Incumbent at index 0 paying 60k/yr of software, challenger at index 1
 * quoting 48k/yr plus a 20k implementation.
 */
function incumbentTable(overrides: Partial<ComparisonTable> = {}): ComparisonTable {
  return {
    vendors: ['Current Vendor', 'Challenger'],
    normalizedHeadcount: 500,
    incumbentIndex: 0,
    sections: [
      {
        name: 'Software Fees (Recurring)',
        rows: [{ id: 'core_hr', label: 'Core HR', values: [cell(60000), cell(48000)] }],
      },
      {
        name: 'Implementation Fees (One-Time)',
        rows: [
          {
            id: 'impl_base',
            label: 'Base Implementation',
            values: [alreadyImplemented(), cell(20000)],
          },
        ],
      },
      {
        name: 'Totals',
        rows: [
          { id: 'year1_before_discounts', label: 'Year 1 (Before Discounts)', values: [cell(0), cell(0)], isSubtotal: true },
          { id: 'year1_discounts', label: 'Year 1 Discounts', values: [cell(0), cell(0)], isDiscount: true },
          { id: 'year1', label: 'Year 1 Total', values: [cell(0), cell(0)], isSubtotal: true },
          { id: 'year2', label: 'Year 2 Total', values: [cell(0), cell(0)], isSubtotal: true },
          { id: 'year3', label: 'Year 3 Total', values: [cell(0), cell(0)], isSubtotal: true },
          { id: 'total3yr', label: '3-Year Total', values: [cell(0), cell(0)], isSubtotal: true },
        ],
      },
    ],
    ...overrides,
  };
}

function totalsRow(table: ComparisonTable, rowId: string): TableRow | undefined {
  return table.sections.find((s) => s.name === 'Totals')?.rows.find((r) => r.id === rowId);
}

function amountOf(table: ComparisonTable, rowId: string, vi: number): number | null | undefined {
  return totalsRow(table, rowId)?.values[vi]?.amount;
}

// ─── Delta rows ──────────────────────────────────────────────────────────────

describe('recalculateTable delta rows', () => {
  it('excludes the incumbent’s already-paid implementation from Year 1', () => {
    const result = recalculateTable(incumbentTable(), {}, {});

    // Incumbent: software only. Challenger: software + implementation.
    expect(amountOf(result, 'year1', 0)).toBe(60000);
    expect(amountOf(result, 'year1', 1)).toBe(68000);
  });

  it('adds a signed delta row under each total', () => {
    const result = recalculateTable(incumbentTable(), {}, {});

    // Year 1 costs more to switch, because of the implementation fee.
    const d1 = totalsRow(result, 'delta_year1');
    expect(d1?.isDelta).toBe(true);
    expect(d1?.values[1].amount).toBe(8000);
    expect(d1?.values[1].display).toBe('+$8,000');
    expect(d1?.values[1].note).toBe('13% more than current');

    // From Year 2 the lower software fee shows as a saving.
    const d2 = totalsRow(result, 'delta_year2');
    expect(d2?.values[1].amount).toBe(-12000);
    expect(d2?.values[1].display).toBe('-$12,000');
    expect(d2?.values[1].note).toBe('20% less than current');

    // Over three years, switching wins.
    const d3yr = totalsRow(result, 'delta_total3yr');
    expect(d3yr?.values[1].amount).toBe(-16000);
    expect(d3yr?.values[1].display).toBe('-$16,000');
  });

  it('places each delta directly beneath the total it measures', () => {
    const result = recalculateTable(incumbentTable(), {}, {});
    const ids = result.sections.find((s) => s.name === 'Totals')!.rows.map((r) => r.id);

    expect(ids.indexOf('delta_year1')).toBe(ids.indexOf('year1') + 1);
    expect(ids.indexOf('delta_year2')).toBe(ids.indexOf('year2') + 1);
    expect(ids.indexOf('delta_total3yr')).toBe(ids.indexOf('total3yr') + 1);
  });

  it('shows the incumbent’s own cell as a baseline, never as $0', () => {
    const result = recalculateTable(incumbentTable(), {}, {});
    const baseline = totalsRow(result, 'delta_year1')?.values[0];

    // "$0" in the current column would read as "staying costs nothing".
    expect(baseline?.display).toBe('Baseline');
    expect(baseline?.amount).toBeNull();
    expect(baseline?.status).toBe('na');
  });

  it('is idempotent — recalculating twice does not duplicate delta rows', () => {
    const once = recalculateTable(incumbentTable(), {}, {});
    const twice = recalculateTable(once, {}, {});

    const deltaIds = twice.sections
      .find((s) => s.name === 'Totals')!
      .rows.filter((r) => r.isDelta)
      .map((r) => r.id);

    expect(deltaIds).toEqual(['delta_year1', 'delta_year2', 'delta_year3', 'delta_total3yr']);
    expect(amountOf(twice, 'delta_year1', 1)).toBe(amountOf(once, 'delta_year1', 1));
  });

  it('withholds the figure when a side is incomplete, rather than showing a false saving', () => {
    const table = incumbentTable();
    // Challenger has not priced its software, so its Year 1 total is a partial
    // sum (implementation only). Differencing that against the incumbent's full
    // spend would show a $40,000 saving that does not exist.
    table.sections[0].rows[0].values[1] = cell(null);

    const result = recalculateTable(table, {}, {});
    const d1 = totalsRow(result, 'delta_year1')?.values[1];
    expect(d1?.amount).toBeNull();
    expect(d1?.display).toBe('To be confirmed');
    expect(d1?.isConfirmed).toBe(false);
    expect(d1?.note).toContain('Proposed cost is incomplete');
    // The provisional number is kept, but only as a note.
    expect(d1?.note).toContain('provisionally -$40,000');
  });

  it('adds no delta rows when there is no incumbent', () => {
    const table = incumbentTable();
    delete table.incumbentIndex;

    const result = recalculateTable(table, {}, {});
    expect(result.sections.find((s) => s.name === 'Totals')!.rows.some((r) => r.isDelta)).toBe(
      false
    );
  });

  it('ignores an out-of-range incumbent index rather than throwing', () => {
    const table = incumbentTable({ incumbentIndex: 7 });
    const result = recalculateTable(table, {}, {});
    expect(result.sections.find((s) => s.name === 'Totals')!.rows.some((r) => r.isDelta)).toBe(
      false
    );
  });

  it('derives the delta from a manually overridden total', () => {
    const table = incumbentTable();
    const year1 = table.sections[2].rows.find((r) => r.id === 'year1')!;
    year1.values[1] = { ...cell(100000), isManualOverride: true };

    const result = recalculateTable(table, {}, {});
    // The override stands, and the delta reflects what the advisor sees.
    expect(amountOf(result, 'year1', 1)).toBe(100000);
    expect(amountOf(result, 'delta_year1', 1)).toBe(40000);
  });
});

// ─── Renewal uplift ──────────────────────────────────────────────────────────

describe('incumbent renewal uplift', () => {
  it('holds the incumbent flat by default, so no uplift is assumed unasked', () => {
    const result = recalculateTable(incumbentTable(), {}, {});
    expect(amountOf(result, 'year2', 0)).toBe(60000);
    expect(amountOf(result, 'year3', 0)).toBe(60000);
  });

  it('raises only the incumbent’s recurring costs when an uplift is set', () => {
    const result = recalculateTable(
      incumbentTable({ incumbentUpliftY2: 7, incumbentUpliftY3: 7 }),
      {},
      {}
    );

    // Incumbent: 60,000 → 64,200 → 68,694.
    expect(amountOf(result, 'year2', 0)).toBe(64200);
    expect(amountOf(result, 'year3', 0)).toBe(68694);

    // The challenger is untouched by the incumbent's renewal behaviour.
    expect(amountOf(result, 'year2', 1)).toBe(48000);
    expect(amountOf(result, 'year3', 1)).toBe(48000);

    // Which widens the saving from switching.
    expect(amountOf(result, 'delta_year2', 1)).toBe(-16200);
  });

  it('compounds the uplift with headcount growth rather than replacing it', () => {
    const result = recalculateTable(
      incumbentTable({ headcountGrowthY2: 10, incumbentUpliftY2: 5 }),
      {},
      {}
    );

    // Incumbent: 60,000 × 1.10 × 1.05 = 69,300.
    expect(amountOf(result, 'year2', 0)).toBe(69300);
    // Challenger gets headcount growth only: 48,000 × 1.10 = 52,800.
    expect(amountOf(result, 'year2', 1)).toBe(52800);
  });

  it('records the uplift in the formula so the number is auditable', () => {
    const result = recalculateTable(incumbentTable({ incumbentUpliftY2: 7 }), {}, {});
    expect(totalsRow(result, 'year2')?.values[0].audit?.formula).toContain('renewal uplift');
    expect(totalsRow(result, 'year2')?.values[1].audit?.formula).not.toContain('renewal uplift');
  });
});

// ─── Gate ────────────────────────────────────────────────────────────────────

describe('incumbentError', () => {
  it('ignores projects that are not vs-incumbent', () => {
    expect(incumbentError('comparison', null, ['A', 'B'])).toBeNull();
    expect(incumbentError('standalone', null, ['A'])).toBeNull();
  });

  it('asks for an incumbent when none is flagged', () => {
    expect(incumbentError('vs_incumbent', null, ['A', 'B'])).toMatch(/which vendor is the incumbent/i);
    expect(incumbentError('vs_incumbent', '  ', ['A', 'B'])).toMatch(/which vendor is the incumbent/i);
  });

  it('catches an incumbent whose documents were all removed', () => {
    const error = incumbentError('vs_incumbent', 'Old Vendor', ['A', 'B']);
    expect(error).toMatch(/Old Vendor/);
    expect(error).toMatch(/no active documents/i);
  });

  it('asks for something to compare against when only the incumbent is present', () => {
    expect(incumbentError('vs_incumbent', 'A', ['A'])).toMatch(/at least one proposal/i);
  });

  it('passes a properly configured project', () => {
    expect(incumbentError('vs_incumbent', 'A', ['A', 'B'])).toBeNull();
  });
});

// ─── Document kinds ──────────────────────────────────────────────────────────

describe('document kinds', () => {
  it('maps each document type to how it should be read', () => {
    expect(documentKindOf('initial_quote')).toBe('proposal');
    expect(documentKindOf('updated_quote')).toBe('proposal');
    expect(documentKindOf('invoice')).toBe('invoice');
    expect(documentKindOf('current_agreement')).toBe('agreement');
  });

  it('defaults an unknown or missing type to a proposal', () => {
    expect(documentKindOf(null)).toBe('proposal');
    expect(documentKindOf(undefined)).toBe('proposal');
    expect(documentKindOf('something_new')).toBe('proposal');
  });

  it('prefers actual billed spend over contracted rates over a quote', () => {
    expect(mergedDocumentKind(['current_agreement', 'invoice'])).toBe('invoice');
    expect(mergedDocumentKind(['current_agreement', 'supplemental'])).toBe('agreement');
    expect(mergedDocumentKind(['initial_quote', 'supplemental'])).toBe('proposal');
    expect(mergedDocumentKind([])).toBe('proposal');
  });
});
