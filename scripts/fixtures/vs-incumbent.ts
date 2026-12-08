/**
 * A current-vs-proposed table, for exercising the vs-incumbent PDF.
 *
 * Derived from the three-vendor comparison so the arithmetic stays consistent:
 * UKG's column is reinterpreted as today's spend from invoices, Dayforce's as
 * the proposal, and the real recalculation engine produces the delta rows. That
 * matters because the deltas are the rows this document exists for, and hand
 * written ones would not exercise how the engine withholds a figure when either
 * side is incomplete.
 *
 * Dev-only: imported by scripts/, never by the app.
 */
import { recalculateTable } from '@/lib/recalculate';
import { ComparisonTable, VendorValue } from '@/types';
import { COMPARISON_TABLE, COMPARISON_VENDOR_COLORS } from './comparison';

/** UKG is the incumbent, Dayforce the challenger; Rippling is dropped. */
const KEEP = [0, 1];

function label(display: string, status: VendorValue['status']): VendorValue {
  return { amount: null, display, note: null, citation: null, isConfirmed: true, status };
}

function build(): ComparisonTable {
  const table: ComparisonTable = structuredClone(COMPARISON_TABLE);
  table.vendors = KEEP.map((i) => COMPARISON_TABLE.vendors[i]);
  for (const section of table.sections) {
    for (const row of section.rows) {
      row.values = KEEP.map((i) => row.values[i]);
    }
  }

  for (const section of table.sections) {
    for (const row of section.rows) {
      if (row.isSubtotal || row.isSectionSubtotal || row.isPepm) continue;

      // The incumbent went live years ago, so its one-time fees are sunk rather
      // than quoted. This is the single most common shape of a real
      // vs-incumbent table and the reason the grey chip exists.
      if (section.name === 'Implementation Fees (One-Time)') {
        row.values[0] = label('Already implemented', 'na');
      }

      // An invoice shows what is being paid for, which means it also shows what
      // is not. Benefits administration is the usual gap.
      if (row.label.toLowerCase().includes('benefit')) {
        row.values[0] = label('Not included', 'not_included');
      }
    }
  }

  table.incumbentIndex = 0;
  table.incumbentUpliftY2 = 4;
  table.incumbentUpliftY3 = 4;

  return recalculateTable(table, {});
}

export const INCUMBENT_TABLE: ComparisonTable = build();

export const INCUMBENT_STANDARDIZATION_NOTES: string[] = [
  "Today's column is twelve months of invoices, not a quote. It carries real usage rather than contracted minimums, so where the invoice billed 612 employees against the proposal's 600, the billed figure stands and the gap is noted rather than normalized away.",
  'Implementation is excluded from the current column. It was paid in 2019 and is not recoverable, so charging it against today would make switching look more expensive than it is; Year 1 is shown both ways in Totals.',
  'The current renewal assumes 4% uplift in years two and three. That is the midpoint of what this vendor has applied at renewal across our book, but no uplift letter has arrived, so the three-year delta moves with the assumption.',
];

export const INCUMBENT_VENDOR_NOTES: Record<string, string[]> = {
  UKG: [
    'Benefits administration is absent from the current invoice. A broker-provided portal covers it at no line-item cost, so it is shown as a gap rather than a zero; the proposal charges $21,600 a year for the same service.',
    'The current agreement renewed automatically in March and runs to February 2028. Exiting early triggers the remaining term, so a switch before that date carries about eleven months of overlap the proposal does not price.',
  ],
  Dayforce: [
    'Year 1 carries the full implementation fee, which is why it reads worse than the three-year figure. Year 1 costs $41,150 more than staying put; the three-year position is $125,617 better. Crossover is month nineteen.',
    'The quoted PEPM holds to 600 employees and re-prices above 660. On the growth rate in the current invoices that band is crossed during year two, so the Year 2 and Year 3 figures already assume the higher tier.',
  ],
};

export const INCUMBENT_NEXT_STEPS: string[] = [
  'Get the incumbent renewal quote in writing before negotiating with Dayforce. The 4% assumption is doing real work in the three-year delta, and a signed number either confirms the case for switching or removes it.',
  'Ask Dayforce to hold the sub-660 PEPM band for the full term. On the current headcount trajectory that one concession is worth more over three years than the implementation discount already on the table.',
  'Price the contract overlap into Year 1. The current term runs to February 2028, so any earlier switch pays two vendors for part of a year, and that belongs in the column rather than in a footnote.',
];

export const INCUMBENT_PROJECT_NAME = 'Thatcher Industries Renewal Review';
export const INCUMBENT_CLIENT_NAME = 'Thatcher Industries';
export const INCUMBENT_VENDOR_COLORS = COMPARISON_VENDOR_COLORS;
