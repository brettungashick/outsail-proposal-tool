/**
 * A three-vendor comparison, for exercising the comparison PDF.
 *
 * The single-quote fixture has one column, which says nothing about column
 * colour coding or how sections pack onto pages once there are several
 * vendors. Figures are internally consistent (subtotals sum, totals follow)
 * so the layout is exercised against believable arithmetic.
 *
 * Dev-only: imported by scripts/, never by the app.
 */
import { Citation, ComparisonTable, VendorValue } from '@/types';

const VENDORS = ['UKG', 'Dayforce', 'Rippling'];

function money(amount: number): VendorValue {
  return {
    amount,
    display: `${amount < 0 ? '-' : ''}$${Math.abs(Math.round(amount)).toLocaleString('en-US')}`,
    note: null,
    citation: null,
    isConfirmed: true,
    status: 'currency',
  };
}

function label(display: string, status: VendorValue['status']): VendorValue {
  return { amount: null, display, note: null, citation: null, isConfirmed: status !== 'tbc', status };
}

const bundled = () => label('Included in bundle', 'included_in_bundle');
const included = () => label('Included', 'included');
const tbc = () => label('To be confirmed', 'tbc');
const na = () => label('N/A', 'na');

export const COMPARISON_TABLE: ComparisonTable = {
  vendors: VENDORS,
  normalizedHeadcount: 600,
  sections: [
    {
      name: 'Software Fees (Recurring)',
      rows: [
        { id: 'core_hr', label: 'Core HR', values: [bundled(), money(54000), money(43200)] },
        { id: 'payroll', label: 'Payroll', values: [bundled(), money(39000), money(31200)] },
        { id: 'benefits', label: 'Benefits Administration', values: [bundled(), money(21600), tbc()] },
        { id: 'onboarding', label: 'Onboarding', values: [bundled(), included(), included()] },
        { id: 'time', label: 'Time & Attendance', values: [bundled(), money(18000), money(14400)] },
        {
          id: 'bundled_subscription',
          label: 'Bundled Subscription (Order Form combined $27.00 PEPM)',
          values: [money(194400), na(), na()],
        },
        {
          id: 'bundled_subscription_pepm',
          label: '↳ $27.00 PEPM',
          values: [label('$27.00 PEPM', 'currency'), label('$18.42 PEPM', 'currency'), label('$12.33 PEPM', 'currency')],
          isPepm: true,
        },
        {
          id: 'sw_section_subtotal',
          label: 'Software Subtotal',
          values: [money(194400), money(132600), money(88800)],
          isSubtotal: true,
          isSectionSubtotal: true,
        },
      ],
    },
    {
      name: 'Implementation Fees (One-Time)',
      rows: [
        {
          id: 'impl_base',
          label: 'Base Implementation',
          values: [money(56000), money(42000), money(25000)],
        },
        {
          id: 'data_conversion',
          label: 'Historical Data Conversion',
          values: [tbc(), money(12000), money(8000)],
        },
        {
          id: 'integrations',
          label: 'Integrations / Carrier Feeds',
          values: [bundled(), money(6000), money(4000)],
        },
        {
          id: 'impl_section_subtotal',
          label: 'Implementation Subtotal',
          values: [money(56000), money(60000), money(37000)],
          isSubtotal: true,
          isSectionSubtotal: true,
        },
      ],
    },
    {
      name: 'Service Fees (Recurring)',
      rows: [
        { id: 'aca', label: 'ACA Services - State Filing', values: [money(1250), money(1800), included()] },
        { id: 'cobra', label: 'COBRA Administration', values: [money(7200), money(5400), money(4800)] },
        {
          id: 'svc_section_subtotal',
          label: 'Service Fees Subtotal',
          values: [money(8450), money(7200), money(4800)],
          isSubtotal: true,
          isSectionSubtotal: true,
        },
      ],
    },
    {
      name: 'Discounts',
      rows: [
        {
          id: 'discount_first_year',
          label: 'First Year - Delayed Billing Start',
          values: [money(-67200), money(-15000), na()],
          isDiscount: true,
        },
        {
          id: 'discount_multi_year',
          label: 'Multi-Year Commitment Discount',
          values: [na(), money(-8000), money(-5000)],
          isDiscount: true,
        },
      ],
    },
    {
      name: 'Totals',
      rows: [
        {
          id: 'year1_before_discounts',
          label: 'Year 1 (Before Discounts)',
          values: [money(258850), money(199800), money(130600)],
          isSubtotal: true,
        },
        {
          id: 'year1_discounts',
          label: 'Year 1 Discounts',
          values: [money(-67200), money(-23000), money(-5000)],
          isDiscount: true,
        },
        {
          id: 'year1',
          label: 'Year 1 Total (After Discounts)',
          values: [money(191650), money(176800), money(125600)],
          isSubtotal: true,
        },
        { id: 'year2', label: 'Year 2 Total', values: [money(202850), money(139800), money(93600)], isSubtotal: true },
        { id: 'year3', label: 'Year 3 Total', values: [money(202850), money(139800), money(93600)], isSubtotal: true },
        {
          id: 'total3yr',
          label: '3-Year Total',
          values: [money(597350), money(456400), money(312800)],
          isSubtotal: true,
        },
      ],
    },
  ],
};

// Notes written the way the tightened prompt asks for: a specific headline
// sentence, then the figures behind it.
export const COMPARISON_STANDARDIZATION_NOTES: string[] = [
  'Headcount normalized to 600 across all three vendors. UKG quoted a Launch Quantity of 690 and Rippling priced on 575; both were scaled to 600 so the per-employee rates are comparable, and the original figures are flagged in the vendor notes.',
  "UKG's single bundled rate is not split per module. The Order Form contracts one combined $27.00 PEPM for roughly 16 modules, so individual modules show as ‘Included in bundle’ rather than being summed, which would overstate their cost against Dayforce's itemized pricing.",
  'Rippling Benefits Administration is unpriced and excluded from totals. No rate was quoted, so the Year 1 and three-year figures understate Rippling by whatever that module costs — treat the $312,800 as a floor, not a like-for-like total.',
  'Dayforce implementation includes data conversion; UKG’s does not. Dayforce quotes $12,000 for historical conversion inside its $60,000 implementation, while UKG leaves it unquoted, so UKG’s $56,000 is not the cheaper number it appears to be.',
  'First-year-only discounts are excluded from Year 2 and Year 3. UKG’s $67,200 delayed-billing credit and $15,000 of Dayforce’s discount apply once, which is why Year 2 rises above Year 1 for both.',
];

export const COMPARISON_VENDOR_NOTES: Record<string, string[]> = {
  UKG: [
    'Launch Quantity of 690 exceeds actual headcount by 90. This inflates the $56,000 implementation basis and raises the trigger on the $100-per-employee overage clause; no reason for the gap is stated.',
    'The $67,200 delayed-billing saving may be deferred rather than avoided cost. It assumes a July go-live with billing from November; if go-live slips, the saving disappears and Year 1 rises to $258,850.',
    'Renewal uplift is capped at 8%, above the 3–5% norm. On $202,850 of recurring spend that is roughly $16,200 in the first renewal year, compounding thereafter.',
  ],
  Dayforce: [
    'Pricing is itemized per module, unlike UKG. This makes it easy to model dropping a module, but also means the $132,600 can move if the module list changes before signing.',
    'Implementation is the highest of the three at $60,000. It does include $12,000 of data conversion that UKG leaves unquoted, so the gap to UKG is narrower than the headline suggests.',
  ],
  Rippling: [
    'Benefits Administration was never priced. Every other vendor quotes it; until Rippling does, the $312,800 three-year total is not comparable to the other two columns.',
    'Quoted on 575 employees rather than 600. Figures here are scaled up proportionally; confirm the rate holds at the higher count before relying on it.',
    'Lowest implementation at $25,000, but the least scope detail. Confirm what is excluded before treating the difference against Dayforce as a genuine saving.',
  ],
};

export const COMPARISON_NEXT_STEPS: string[] = [
  'Get Rippling to price Benefits Administration. Without it the $312,800 three-year total is a floor rather than a comparable figure, and Rippling currently wins on price partly because a module is missing.',
  'Challenge UKG on the 690 Launch Quantity. Ask them to rebase the $56,000 implementation fee and the overage trigger on the actual 600 headcount.',
  'Pin down UKG’s delayed-billing credit in writing. Ask for the November billing start to hold regardless of go-live date, which protects $67,200 of Year 1 value.',
  'Ask UKG to cap renewal uplift at 3–5%. The quoted 8% adds roughly $16,200 in the first renewal year alone and compounds against a $202,850 base.',
  'Get UKG to quote historical data conversion as a fixed fee. Dayforce includes it at $12,000; leaving it open exposes the client to a change order after signing.',
];

export const COMPARISON_CITATIONS: Citation[] = [];

export const COMPARISON_PROJECT_NAME = 'Thatcher Industries November 26';
export const COMPARISON_CLIENT_NAME = 'Thatcher Industries';

/** Brand colours as they would come from the Vendor table. */
export const COMPARISON_VENDOR_COLORS: Record<string, string> = {
  UKG: '#2F8F6B',
  Dayforce: '#4277C7',
  Rippling: '#A8582F',
};
