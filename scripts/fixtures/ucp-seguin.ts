/**
 * The UCP Seguin December 26 standalone review, as a fixture.
 *
 * There is no local database in this environment, so the values here were
 * transcribed from the production export (UCP_Seguin_December_26_-_Review.pdf)
 * to drive before/after export comparisons. Every figure matches that PDF, so
 * a value diff between the old and new exporters is meaningful.
 *
 * Dev-only: imported by scripts/, never by the app.
 */
import { Citation, ComparisonTable, StandaloneReview, VendorValue } from '@/types';

const V = 'UKG';

function money(amount: number, note: string | null = null): VendorValue {
  return {
    amount,
    // The real analysis stores cents from the monthly-to-annual conversions
    // but writes a rounded display, which is why the PDF showed $1,250 where
    // Excel showed $1,250.04. Reproduce that split faithfully.
    display: `$${Math.round(amount).toLocaleString('en-US')}`,
    note,
    citation: null,
    isConfirmed: true,
    status: 'currency',
  };
}

function text(display: string, status: VendorValue['status'], note: string | null = null): VendorValue {
  return { amount: null, display, note, citation: null, isConfirmed: status !== 'tbc', status };
}

const bundled = () => text('Included in bundle', 'included_in_bundle');
const tbc = () => text('To be confirmed', 'tbc');

export const UCP_SEGUIN_TABLE: ComparisonTable = {
  vendors: [V],
  normalizedHeadcount: 600,
  sections: [
    {
      name: 'Software Fees (Recurring)',
      rows: [
        { id: 'core_hr', label: 'Core HR (UKG Ready HR, Document Manager, Leave)', values: [bundled()] },
        { id: 'payroll', label: 'Payroll (UKG Ready Payroll Bundle w/ SmartCheck)', values: [bundled()] },
        {
          id: 'benefits',
          label: 'Benefits Administration (UKG Ready Benefits, ACA Manager, Premium Benefits Service)',
          values: [bundled()],
        },
        { id: 'onboarding', label: 'Onboarding', values: [bundled()] },
        { id: 'time', label: 'Time & Attendance (UKG Ready Time & Advanced Scheduling)', values: [bundled()] },
        { id: 'ats', label: 'ATS / Recruiting (UKG Ready Recruiting)', values: [bundled()] },
        { id: 'lms', label: 'LMS / Learning (UKG Ready Learning, incl. 50 courses)', values: [bundled()] },
        { id: 'performance', label: 'Performance Management (UKG Ready Performance)', values: [bundled()] },
        { id: 'compensation', label: 'Compensation Management (UKG Ready Compensation)', values: [bundled()] },
        {
          id: 'bundled_subscription',
          label: 'Bundled Subscription (Order Form combined $27.00 PEPM)',
          values: [money(194400, '$27.00 PEPM × 600 × 12')],
        },
        {
          id: 'bundled_subscription_pepm',
          // The arrow is what the old export printed as "!³".
          label: '↳ $27.00 PEPM',
          values: [text('$27.00 PEPM', 'currency')],
          isPepm: true,
        },
        { id: 'gptw_hub', label: 'Great Place To Work Hub (optional add-on)', values: [tbc()] },
        { id: 'beacon', label: 'Beacon - Rewards & Recognition (optional add-on)', values: [tbc()] },
        {
          id: 'sw_section_subtotal',
          label: 'Software Subtotal',
          values: [money(194400)],
          isSubtotal: true,
          isSectionSubtotal: true,
        },
      ],
    },
    {
      name: 'Implementation Fees (One-Time)',
      rows: [
        { id: 'launch_fee', label: 'UKG Ready Launch Fixed Fee (base implementation)', values: [money(56000)] },
        {
          id: 'client_side_support',
          label: 'Client-Side Support & Optimization Services (optional, Enhanced HCM partner)',
          values: [money(50000)],
        },
        { id: 'data_conversion', label: 'Historical Data Import / Data Conversion', values: [tbc()] },
        { id: 'time_clocks', label: 'Hardware Time Clocks', values: [tbc()] },
        {
          id: 'interface_files',
          label: 'Interface Files / Carrier Feeds (8 included; additional)',
          values: [bundled()],
        },
        {
          id: 'overage_launch',
          label: 'Additional Employee Launch Fee (if HC > 110% of Launch Qty)',
          values: [text('$100 per employee', 'tbc')],
        },
        {
          id: 'impl_section_subtotal',
          label: 'Implementation Subtotal',
          values: [money(106000)],
          isSubtotal: true,
          isSectionSubtotal: true,
        },
      ],
    },
    {
      name: 'Service Fees (Recurring)',
      rows: [
        { id: 'aca_filing', label: 'ACA Services - State Filing', values: [money(1250.04, '$104.17/mo × 12')] },
        { id: 'cobra', label: 'COBRA Administration', values: [money(7200, '$1.00 PIEPM × 600 × 12')] },
        {
          id: 'managed_benefits',
          label: 'Managed Benefits (full-service, OPTIONAL add-on)',
          // Hidden from the subtotal per advisor, which is why Services total
          // $8,450 rather than $58,850.
          values: [money(50400, 'Optional — excluded from base totals')],
        },
        { id: 'tax_filing', label: 'Year-End Tax Filing / W-2 Processing', values: [tbc()] },
        {
          id: 'support_services',
          label:
            'Named Account Manager, Customer Success, Rapid Response 24/7, Live Chat, Unlimited Training, Community',
          values: [bundled()],
        },
        {
          id: 'svc_section_subtotal',
          label: 'Service Fees Subtotal',
          values: [money(8450.04)],
          isSubtotal: true,
          isSectionSubtotal: true,
        },
      ],
    },
    {
      name: 'Discounts',
      rows: [
        {
          id: 'discount_core_bundle',
          label: 'Core Bundle Discount (24%)',
          values: [text('Applied in $27 rate', 'na')],
          isDiscount: true,
        },
        {
          id: 'discount_launch_fee',
          label: 'First Year - Bundled Launch Fee Discount (30%)',
          values: [text('Applied in $56k fee', 'na')],
          isDiscount: true,
        },
        {
          id: 'discount_delayed_billing',
          label: 'First Year - Delayed Billing Start Savings',
          values: [{ ...money(-67200), display: '-$67,200' }],
          isDiscount: true,
        },
        {
          id: 'discount_premium_benefits',
          label: 'Premium Benefits Service Included at No Cost',
          values: [text('Included', 'included')],
          isDiscount: true,
        },
        {
          id: 'discount_aspire',
          label: 'First Year - Aspire 2027 Conference Tickets (2 passes)',
          values: [{ ...money(-4000), display: '-$4,000' }],
          isDiscount: true,
        },
      ],
    },
    {
      name: 'Totals',
      rows: [
        { id: 'year1_before_discounts', label: 'Year 1 (Before Discounts)', values: [money(308850.04)], isSubtotal: true },
        {
          id: 'year1_discounts',
          label: 'Year 1 Discounts',
          values: [{ ...money(-71200), display: '-$71,200' }],
          isDiscount: true,
        },
        { id: 'year1', label: 'Year 1 Total (After Discounts)', values: [money(237650.04)], isSubtotal: true },
        { id: 'year2', label: 'Year 2 Total', values: [money(202850.04)], isSubtotal: true },
        { id: 'year3', label: 'Year 3 Total', values: [money(202850.04)], isSubtotal: true },
        { id: 'total3yr', label: '3-Year Total', values: [money(643350.12)], isSubtotal: true },
      ],
    },
  ],
};

export const UCP_SEGUIN_STANDARDIZATION_NOTES: string[] = [
  "Headcount normalized to 600 Compensated Employees per advisor instruction. The Order Form's Launch Quantity of 690 was NOT used for pricing; it is flagged as a discrepancy to clarify with UKG before signing.",
  "Recurring software normalized to the actual contracted Order Form bundle of $27.00 PEPM: $27.00 × 600 × 12 = $194,400/yr. The TCO's $28.00 PEPM was treated as an illustrative example (per advisor) and the $17.75 summed-discounted-core figure was superseded by the $27.00 Order Form rate.",
  "Individual module list PEPMs (Time $5.00, Payroll $6.50, HR $7.00, etc.) are shown as 'Included in bundle' because the Order Form contracts a single combined rate; they are not additively summed to avoid overstating cost.",
  'ACA State Filing converted from monthly flat $104.17 × 12 = $1,250.04/yr.',
  'COBRA Administration converted from $1.00 Per-Individual-Enrolled-per-month × 600 × 12 = $7,200/yr. Note actual cost varies with enrolled population; the $1,200 flat-fee note in raw text is inconsistent and should be confirmed.',
  // The arrow here is what the old export printed as "!’", and the line that
  // got visually clipped mid-word at "= $7.00 PE".
  'Managed Benefits treated as OPTIONAL and EXCLUDED from base totals per advisor. If elected, midpoint of $6.00–$8.00 range = $7.00 PEPM → $7.00 × 600 × 12 = $50,400/yr.',
  "Implementation includes the $56,000 fixed launch fee plus the optional $50,000 client-side support (email's $50,000 used as the real figure over TCO's $40,000, per advisor). Client-side support is incremental to UKG's fee.",
  'The 24% core bundle discount and 30% launch fee discount are already embedded in the $27 rate and $56k fee respectively, so they are not applied again in the discount totals to avoid double counting.',
  'Delayed Billing Start ($67,200) and Aspire tickets ($4,000) treated as first-year-only and excluded from Year 2/3.',
];

export const UCP_SEGUIN_VENDOR_NOTES: Record<string, string[]> = {
  [V]: [
    'Rate discrepancy: Order Form $27.00 PEPM vs TCO $28.00 PEPM vs summed discounted core $17.75 PEPM. Advisor confirms $27.00 (Order Form) is the real contracted rate; get written confirmation of exactly which modules the Order Form services column (Q-520937, page 2) includes.',
    'Launch Quantity of 690 Compensated Employees exceeds current 600 headcount by 90 with no stated reason. This drives the $56,000 launch fee and the 110%-overage $100/employee clause. MUST clarify with UKG before signing.',
    "Managed Benefits priced as a $6–$8 PEPM range with 'TBD' discount — optional add-on worth ~$50,400/yr if elected; get a firm rate.",
    'Three referenced attachments (Historical Data Import, Hardware Clock pricing, Payroll fees schedule) were NOT provided. TCO explicitly excludes data conversion, hardware clocks, and payroll transaction fees — all common sources of unbudgeted cost.',
    'Client-side support conflicts between email ($50,000 / 250 hrs) and TCO ($40,000); email figure used per advisor. This is incremental to the $56k UKG fee.',
    'Expense Tracking and Workforce Insights appear on the Order Form but have no Module Breakdown pricing — confirm they are included at no incremental cost within the $27 bundle.',
    "COBRA raw text contains both a $1.00 PIEPM rate and a '$1200 flat fee' note — internally inconsistent; confirm the billing basis.",
    '8% annual uplift cap at renewal (month 37+) is above typical market; pricing is locked during the initial 36-month term.',
    'Two expiration dates present (Order Form 12/31/2026; Module Breakdown proposal 7/1/2026) — confirm which governs, and note the Aspire ticket perk requires a December signing.',
    "Delayed billing 'savings' of $67,200 may simply be deferred cost from running live ~4 months unbilled, and could disappear if go-live slips past July 2027 — open question.",
  ],
};

export const UCP_SEGUIN_NEXT_STEPS: string[] = [
  'Get written confirmation from UKG of the exact module list included in the $27.00 PEPM bundle, referencing the Q-520937 Order Form services column (page 2), and confirm Expense Tracking and Workforce Insights are in-bundle at no extra cost.',
  'Challenge the 690 Launch Quantity vs 600 actual headcount — ask UKG to reprice the $56,000 launch fee on a 600 basis and clarify why the overage clause references 690.',
  'Request the three missing attachments: Historical Data Import pricing, Hardware Clock pricing, and the payroll fees schedule, so data conversion, clocks, and per-payroll transaction fees can be budgeted.',
  'Decide whether to elect the optional $50,000 client-side support and whether Managed Benefits (~$50,400/yr) is needed; get a firm Managed Benefits rate to replace ‘TBD’.',
  "Clarify the Delayed Billing Start 'savings' of $67,200 — is it a true concession or deferred cost, and what protects the client if go-live slips past July 2027?",
  'Push to cap the post-term annual uplift at 3–5% (quote currently says 8%) and secure a longer price-lock or renewal protection.',
  'Reconcile the COBRA billing basis ($1.00 PIEPM vs $1,200 flat fee note) and confirm ACA State Filing is the only compliance-service line.',
  'Confirm which quote expiration date governs (7/1/2026 vs 12/31/2026) and whether the December-signing Aspire perk is worth accelerating the timeline.',
];

export const UCP_SEGUIN_CITATIONS: Citation[] = [
  {
    documentId: 'doc_order_form',
    documentName: 'UKG Order Form Q-520937.pdf',
    vendorName: V,
    excerpt:
      'Combined bundle rate of $27.00 PEPM for the elected module set, Launch Quantity 690 Compensated Employees, 36-month initial term.',
  },
  {
    documentId: 'doc_tco',
    documentName: 'UKG Ready TCO Summary.xlsx',
    vendorName: V,
    excerpt:
      'Illustrative $28.00 PEPM; excludes data conversion, hardware clocks and payroll transaction fees. Client-side support shown at $40,000.',
  },
  {
    documentId: 'doc_email',
    documentName: 'Enhanced HCM support scope (email).txt',
    vendorName: V,
    excerpt: 'Client-side support and optimization services quoted at $50,000 for 250 hours.',
  },
];

export const UCP_SEGUIN_REVIEW: StandaloneReview = {
  costNuances: [
    {
      id: 'nuance_1',
      title: '8% annual uplift cap at renewal — above market',
      detail:
        'The contract locks pricing during the 36-month initial term but allows an 8% per-annum increase after that at renewal (stated as a cap). At $202,850/yr in recurring cost, an 8% renewal increase adds roughly $16,228 in the first renewal year alone and compounds thereafter. This is materially above the 3–5% that is typical in the market.',
      severity: 'high',
      citation: null,
      estimatedValue: 16228,
    },
    {
      id: 'nuance_2',
      title: "Launch fee priced on 690 employees, not the client's 600",
      detail:
        "The $56,000 launch fee and the overage clause are built on a Launch Quantity of 690 Compensated Employees, 90 more than the client's actual 600. This both inflates the one-time fee basis and sets a higher threshold/trigger structure for the $100-per-employee overage. The reason for the 90-employee gap is unexplained and should be corrected before signing.",
      severity: 'high',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'nuance_3',
      title: "$67,200 'delayed billing savings' may be deferred, not avoided, cost",
      detail:
        'The quoted $67,200 saving assumes a July 2027 go-live with a November 1, 2027 billing start, i.e. ~4 months live without being billed. If this is simply unbilled runway rather than a negotiated concession, it is deferred cost rather than a true discount, and it disappears entirely if go-live slips past July. The Year 1 total swings by ~$67,200 depending on how this resolves.',
      severity: 'high',
      citation: null,
      estimatedValue: 67200,
    },
    {
      id: 'nuance_4',
      title: '$100-per-employee overage above 110% of Launch Quantity',
      detail:
        'If headcount exceeds 110% of the Launch Quantity, the client owes $100 per additional employee as a launch fee. On the 690 basis this trigger is ~759 employees; on a corrected 600 basis it would be ~660. Clarifying the basis materially changes how much headroom the client has before the overage bites.',
      severity: 'medium',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'nuance_5',
      title: 'Aspire ticket and billing-start perks are conditional on signing timing',
      detail:
        'The two Aspire 2027 conference passes ($4,000) are contingent on signing in December, and the Order Form carries a 12/31/2026 expiry while the Module Breakdown proposal expires 7/1/2026. These timing conditions create pressure to sign quickly for perks of relatively small dollar value; the client should not let a $4,000 perk drive a $643k decision.',
      severity: 'low',
      citation: null,
      estimatedValue: 4000,
    },
    {
      id: 'nuance_6',
      title: 'Single bundled PEPM obscures per-module value and churn risk',
      detail:
        'All elected modules are rolled into one $27.00 PEPM figure with no per-module pricing on the Order Form. This makes it hard to know what dropping or adding a module does to price, and leaves Expense Tracking and Workforce Insights (on the Order Form but unpriced) ambiguous. The lack of module-level transparency weakens the client’s leverage at renewal.',
      severity: 'medium',
      citation: null,
      estimatedValue: null,
    },
  ],
  missingItems: [
    {
      id: 'missing_1',
      title: 'Historical data conversion / migration not priced',
      detail:
        'The Historical Data Import attachment was not provided and the TCO explicitly excludes data conversion. For a 600-employee multi-module implementation this is commonly a $10,000–$40,000 one-time item; the midpoint estimate below is a general industry figure, not a UKG quote.',
      severity: 'high',
      citation: null,
      estimatedValue: 25000,
    },
    {
      id: 'missing_2',
      title: 'Payroll transaction / year-end tax filing fees not disclosed',
      detail:
        'The payroll fees schedule attachment is missing and the TCO excludes payroll transaction fees. Per-payroll-run, W-2/1099, and tax-filing charges are common recurring costs that can add several thousand dollars per year beyond the bundle. Amount cannot be computed from the quote.',
      severity: 'high',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'missing_3',
      title: 'Hardware time clocks not priced',
      detail:
        'The Hardware Clock pricing attachment was not provided and the TCO excludes clocks. If the Time & Attendance module requires physical clocks, hardware plus installation typically runs $500–$1,500 per unit. Amount depends on number of clocks and is not quoted.',
      severity: 'medium',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'missing_4',
      title: 'Additional interface feeds beyond the 8 included',
      detail:
        'Eight interface/carrier feeds are included; each additional feed is $1,000 during Launch. Organizations with multiple benefit carriers, a 401(k) provider, and a GL integration often exceed 8 feeds. Each extra feed is a defined $1,000 one-time cost that is not yet quantified.',
      severity: 'medium',
      citation: null,
      estimatedValue: 1000,
    },
    {
      id: 'missing_5',
      title: 'GL / accounting integration not separately addressed',
      detail:
        'The quote does not call out a specific general-ledger integration line; it would presumably consume one of the 8 included feeds, but scope and any payroll-to-GL mapping effort is unstated. Confirm it is in-scope to avoid a change order mid-implementation.',
      severity: 'medium',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'missing_6',
      title: "Managed Benefits rate unfirmed ('TBD')",
      detail:
        "If full-service benefits administration is needed, Managed Benefits is quoted only as a $6–$8 PEPM range with a 'TBD' discount. At the $7.00 midpoint that is ~$50,400/yr — a large unbudgeted recurring line if the client decides it needs the service. This is a range from the quote, not a firm price.",
      severity: 'medium',
      citation: null,
      estimatedValue: 50400,
    },
  ],
  negotiationLevers: [
    {
      id: 'lever_1',
      title: 'Cap post-term annual uplift at 3–5% instead of 8%',
      detail:
        'The quote sets an 8% renewal uplift cap. On ~$202,850 recurring, cutting that to 4% saves roughly $8,114 in the first renewal year and compounds every year after. Push for 3–5% as a market-standard cap in exchange for signing.',
      severity: 'high',
      citation: null,
      estimatedValue: 8114,
    },
    {
      id: 'lever_2',
      title: 'Reprice the $56,000 launch fee off 600, not 690',
      detail:
        'The launch fee is built on a 690 Launch Quantity, 15% above actual headcount. Ask UKG to rebase the fixed fee and the overage threshold to 600 employees; even a proportional correction could reduce the one-time launch cost or at minimum lower the overage trigger.',
      severity: 'high',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'lever_3',
      title: "Convert the 'delayed billing savings' into a contractual go-live date protection",
      detail:
        'The $67,200 saving hinges on a July 2027 go-live. Ask UKG to guarantee the November 1, 2027 billing start regardless of go-live slippage (or to credit lost months), so the client keeps the benefit even if implementation runs late. This protects up to $67,200 of Year 1 value.',
      severity: 'high',
      citation: null,
      estimatedValue: 67200,
    },
    {
      id: 'lever_4',
      title: 'Fix the $27 PEPM rate and lock the module list in writing',
      detail:
        'With a single bundled $27.00 PEPM covering ~16 modules, ask UKG to enumerate the exact in-bundle modules (including Expense Tracking and Workforce Insights) and confirm no module can be unbundled and repriced upward mid-term. This protects the ~$194,400/yr software spend from scope erosion.',
      severity: 'medium',
      citation: null,
      estimatedValue: null,
    },
    {
      id: 'lever_5',
      title: 'Get data conversion and payroll transaction fees quoted as fixed, bundled items',
      detail:
        'Data conversion, hardware clocks, and payroll transaction fees are all excluded and unpriced. Ask UKG to quote historical data conversion as a fixed fee inside the $56,000 launch (rather than a later T&M change order) and to disclose the payroll fees schedule now. A typical conversion runs ~$25,000, so folding it in avoids a surprise.',
      severity: 'medium',
      citation: null,
      estimatedValue: 25000,
    },
    {
      id: 'lever_6',
      title: 'Negotiate extra interface feeds into the included allotment',
      detail:
        'Only 8 feeds are included at $1,000 each beyond that. If the client expects to exceed 8 (multiple carriers + 401(k) + GL), ask UKG to raise the included feed count to 10–12 at no charge during Launch. Each feed negotiated in saves $1,000 one-time.',
      severity: 'low',
      citation: null,
      estimatedValue: 1000,
    },
    {
      id: 'lever_7',
      title: 'Add a termination-for-convenience / early-exit window',
      detail:
        'The quote commits to a 36-month term with renewal but says nothing about early-exit rights. Given the unresolved launch-quantity and billing-start questions, ask for a termination-for-convenience window (e.g., after Year 1 with notice) to limit lock-in on a ~$643,350 three-year commitment.',
      severity: 'medium',
      citation: null,
      estimatedValue: null,
    },
  ],
  // These four are written by reconcileBenchmarks from the generated table and
  // the peer set, not by the model: every figure is per employee so that a
  // 600-person deal can be compared with a 3,000-person one.
  benchmarks: [
    {
      metric: 'Software PEPM',
      thisQuote: '$27.00',
      benchmark: 'median $29.47 \u00B7 typical $26.10\u2013$33.40 (6 past UKG quotes)',
      verdict: 'in_range',
      detail:
        'The bundled software rate sits just under the median for this vendor, which is favourable given how broad the included module set is. Adding optional Managed Benefits (~$7.00 PEPM) would push it above.',
    },
    {
      metric: 'Implementation per employee',
      thisQuote: '$177',
      benchmark: 'median $62 \u00B7 typical $48\u2013$84 (6 past UKG quotes)',
      verdict: 'above_market',
      detail:
        'Implementation is roughly three times what this vendor usually charges per head, and it is priced on 690 employees rather than 600. This is the strongest single basis for pushing the number down.',
    },
    {
      metric: 'Year 1 all-in PEPM',
      thisQuote: '$33.01',
      benchmark: 'median $34.20 \u00B7 typical $30.10\u2013$39.40 (6 past UKG quotes)',
      verdict: 'in_range',
      detail:
        'Year 1 lands at the median once the one-time fees are spread across the headcount. It relies on the uncertain $67,200 delayed-billing saving; without it the figure moves above the typical band.',
    },
    {
      metric: '3-year all-in PEPM',
      thisQuote: '$29.78',
      benchmark: 'median $30.90 \u00B7 typical $27.80\u2013$35.10 (6 past UKG quotes)',
      verdict: 'in_range',
      detail:
        'Over three years the competitive software rate offsets the above-market implementation fee. Unpriced items — data conversion, payroll transaction fees, optional Managed Benefits — would push the real figure higher.',
    },
  ],
};

export const UCP_SEGUIN_PROJECT_NAME = 'UCP Seguin December 26';
export const UCP_SEGUIN_CLIENT_NAME = 'UCP Seguin';
