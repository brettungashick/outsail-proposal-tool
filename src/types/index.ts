export type CellStatus = 'currency' | 'included' | 'included_in_bundle' | 'not_included' | 'tbc' | 'na' | 'hidden';

export interface VendorValue {
  amount: number | null;
  display: string;
  note: string | null;
  citation: Citation | null;
  isConfirmed: boolean;
  status?: CellStatus;
  isManualOverride?: boolean;
  audit?: CellAudit;
}

export interface TableRow {
  id: string;
  label: string;
  values: VendorValue[];
  isSubtotal?: boolean;
  isSectionSubtotal?: boolean;
  isDiscount?: boolean;
  isPepm?: boolean;
  /** A difference against the incumbent's cost, not a cost in its own right. */
  isDelta?: boolean;
}

export interface TableSection {
  id?: string; // Stable section ID (optional for backward compat)
  name: string;
  rows: TableRow[];
}

export interface ComparisonTable {
  vendors: string[];
  normalizedHeadcount: number;
  sections: TableSection[];
  auditLog?: CellAuditEvent[];
  headcountGrowthY2?: number; // percentage, e.g. 5 for 5%
  headcountGrowthY3?: number;
  /**
   * vs_incumbent mode: index into `vendors` of the column holding today's
   * spend. Every other column is measured against it. Undefined in the other
   * modes, which have no baseline.
   */
  incumbentIndex?: number;
  /**
   * Renewal uplift the incumbent is assumed to apply, as a percentage. Applied
   * to the incumbent's recurring costs on top of headcount growth, so staying
   * put is not modelled as free. Defaults to 0 — flat — until an advisor sets it.
   */
  incumbentUpliftY2?: number;
  incumbentUpliftY3?: number;
}

export interface Citation {
  documentId: string;
  documentName: string;
  vendorName: string;
  excerpt: string;
}

/**
 * How a project frames its analysis.
 * - comparison: several vendors side by side (the original experience)
 * - standalone: one vendor's quote, reviewed on its own merits
 * - vs_incumbent: today's spend (invoices/agreements) against proposed future cost
 */
export type ProjectType = 'comparison' | 'standalone' | 'vs_incumbent';

export const PROJECT_TYPES: ProjectType[] = ['comparison', 'standalone', 'vs_incumbent'];

export type ReviewSeverity = 'high' | 'medium' | 'low';

/** One observation in a standalone review. */
export interface ReviewFinding {
  id: string;
  title: string;
  detail: string;
  severity: ReviewSeverity;
  citation: Citation | null;
  /** Annual dollars at stake, when the quote supports an estimate. */
  estimatedValue: number | null;
}

export type BenchmarkVerdict = 'above_market' | 'in_range' | 'below_market' | 'no_data';

/** One metric from this quote measured against comparable completed projects. */
export interface BenchmarkStat {
  metric: string;
  thisQuote: string;
  benchmark: string;
  verdict: BenchmarkVerdict;
  detail: string;
}

/**
 * The review layer that replaces vendor-vs-vendor analysis when there is only
 * one quote on the table.
 */
export interface StandaloneReview {
  costNuances: ReviewFinding[];
  missingItems: ReviewFinding[];
  negotiationLevers: ReviewFinding[];
  benchmarks: BenchmarkStat[];
}

export interface AnalysisResult {
  comparisonTable: ComparisonTable;
  standardizationNotes: string[];
  vendorNotes: Record<string, string[]>;
  nextSteps: string[];
  citations: Citation[];
}

/** A standalone analysis: the same cost table, plus the single-quote review. */
export interface StandaloneReviewResult extends AnalysisResult {
  review: StandaloneReview;
}

export interface ParsedDiscount {
  id: string;
  name: string;
  amount: number | null;
  type: 'percentage' | 'flat' | 'unknown';
  percentageValue: number | null;
  rawText: string;
  appliesToYear?: number | null;
}

export interface ParsedProposal {
  vendorName: string;
  documentId: string;
  documentName: string;
  headcount: number | null;
  contractTermMonths: number | null;
  modules: ParsedModule[];
  implementationItems: ParsedLineItem[];
  serviceItems: ParsedLineItem[];
  discounts: ParsedDiscount[];
  notableTerms: string[];
  unknowns: string[];
}

export interface ParsedModule {
  name: string;
  description: string;
  feeAmount: number | null;
  feeType: string;
  isRange: boolean;
  rangeMin: number | null;
  rangeMax: number | null;
  rawText: string;
}

export interface ParsedLineItem {
  name: string;
  amount: number | null;
  feeType: string;
  isOneTime: boolean;
  isRecurring: boolean;
  rawText: string;
  isRange: boolean;
  rangeMin: number | null;
  rangeMax: number | null;
}

// Discount toggle state: { "VendorName": { "discountId": true/false } }
export type DiscountToggles = Record<string, Record<string, boolean>>;

// Hidden row toggle state: { "rowId": true } — rows hidden for standardization
export type HiddenRows = Record<string, boolean>;

export interface SourcePointer {
  documentId: string;
  documentName: string;
  vendorName: string;
  label: string;
  charOffsetStart: number;
  charOffsetEnd: number;
}

export interface CellAudit {
  sources: SourcePointer[];
  override: { priorDisplay: string; priorAmount: number | null; overriddenBy: string; overriddenAt: string } | null;
  formula: string | null;
  playbookRuleId?: string;
  playbookRuleVersion?: number;
}

export interface CellAuditEvent {
  type: string;
  timestamp: string;
  cellPath: string;
  userId: string | null;
  display: string;
  amount: number | null;
}

export interface ClarifyingQuestion {
  id: string;
  category: 'missing_data' | 'ambiguity' | 'discrepancy' | 'assumption' | 'general';
  vendorName: string | null;
  question: string;
  context: string;
  suggestedDefault: string | null;
}
