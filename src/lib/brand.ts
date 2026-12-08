/**
 * OutSail brand tokens for generated deliverables.
 *
 * The PDF and Excel exporters both read from here so a colour is defined once.
 * jsPDF wants RGB triples; ExcelJS wants ARGB hex strings, so each token is
 * exposed in both shapes rather than converted at each call site.
 */

export type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

/** ExcelJS colours are ARGB, not RGB. */
function argb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase()}`;
}

export const BRAND_HEX = {
  navy: '#1E3A6B',
  accent: '#4277C7',
  panel: '#F4F7FB',
  tint: '#E3EEFF',
  border: '#E2E6EC',
  body: '#3E4359',
  muted: '#818492',
  white: '#FFFFFF',
} as const;

export type BrandColorName = keyof typeof BRAND_HEX;

export const BRAND: Record<BrandColorName, Rgb> = {
  navy: rgb(BRAND_HEX.navy),
  accent: rgb(BRAND_HEX.accent),
  panel: rgb(BRAND_HEX.panel),
  tint: rgb(BRAND_HEX.tint),
  border: rgb(BRAND_HEX.border),
  body: rgb(BRAND_HEX.body),
  muted: rgb(BRAND_HEX.muted),
  white: rgb(BRAND_HEX.white),
};

export const BRAND_ARGB: Record<BrandColorName, string> = {
  navy: argb(BRAND_HEX.navy),
  accent: argb(BRAND_HEX.accent),
  panel: argb(BRAND_HEX.panel),
  tint: argb(BRAND_HEX.tint),
  border: argb(BRAND_HEX.border),
  body: argb(BRAND_HEX.body),
  muted: argb(BRAND_HEX.muted),
  white: argb(BRAND_HEX.white),
};

/** A pill: soft background, darker text of the same hue. */
export interface Pill {
  label: string;
  bgHex: string;
  textHex: string;
  bg: Rgb;
  text: Rgb;
  bgArgb: string;
  textArgb: string;
}

function pill(label: string, bgHex: string, textHex: string): Pill {
  return {
    label,
    bgHex,
    textHex,
    bg: rgb(bgHex),
    text: rgb(textHex),
    bgArgb: argb(bgHex),
    textArgb: argb(textHex),
  };
}

/**
 * Severity pills. Desaturated on purpose — these sit inside a navy-and-blue
 * document and should read as quiet signals, not alarms.
 */
export const IMPACT_PILLS: Record<string, Pill> = {
  high: pill('High', '#FBE9E9', '#A83239'),
  medium: pill('Medium', '#FBF1E1', '#8A6013'),
  low: pill('Low', '#F1F3F6', '#5B6170'),
};

export function impactPill(severity: string | null | undefined): Pill {
  return IMPACT_PILLS[(severity || 'low').toLowerCase()] || IMPACT_PILLS.low;
}

/**
 * Benchmark verdicts. "In range" stays in the brand blue because it is the
 * neutral outcome; only genuinely good or bad news takes on colour.
 */
export const VERDICT_PILLS: Record<string, Pill> = {
  above_market: pill('Above market', '#FBE9E9', '#A83239'),
  in_range: pill('In range', '#E3EEFF', '#1E3A6B'),
  below_market: pill('Below market', '#E7F4EC', '#1F6B45'),
  no_data: pill('No comparables', '#F1F3F6', '#5B6170'),
};

export function verdictPill(verdict: string | null | undefined): Pill {
  return VERDICT_PILLS[(verdict || 'no_data').toLowerCase()] || VERDICT_PILLS.no_data;
}

/**
 * Marks a value the vendor already covers. Deliberately quiet — it should read
 * as a small reassurance beside a dollar figure, not compete with one.
 */
export const INCLUDED_CHIP: Pill = pill('Included', '#ECF6F0', '#2F7A52');

/** Shared copy so the two exports never drift apart. */
export const EXPORT_FOOTER = 'OutSail · Proposal Review · Confidential';
export const EXPORT_FOOTER_COMPARISON = 'OutSail · Proposal Comparison · Confidential';
