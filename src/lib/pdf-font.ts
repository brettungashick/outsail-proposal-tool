import type jsPDF from 'jspdf';
import { INTER_FONTS, INTER_CODEPOINTS } from '@/lib/export-assets/inter';

/**
 * Register Inter with a jsPDF document.
 *
 * Inter is embedded as a subset TTF rather than linked, so the PDF renders the
 * same everywhere. If registration fails the document still has Helvetica, and
 * every caller goes through `set()` and `sanitize()`, so a failure costs
 * typography and nothing else.
 */

export type FontWeight = 'regular' | 'semibold' | 'bold';

const WEIGHT_TO_STYLE: Record<FontWeight, string> = {
  regular: 'normal',
  semibold: 'semibold',
  bold: 'bold',
};

export interface FontSetup {
  /** True when Inter embedded; false when the document fell back to Helvetica. */
  embedded: boolean;
  set: (doc: jsPDF, weight: FontWeight) => void;
  /** Make a string safe to draw with whichever font actually loaded. */
  sanitize: (text: string) => string;
}

function styleFor(weight: number): string {
  if (weight >= 700) return 'bold';
  if (weight >= 600) return 'semibold';
  return 'normal';
}

export function registerInter(doc: jsPDF): FontSetup {
  let embedded = false;

  try {
    for (const font of INTER_FONTS) {
      doc.addFileToVFS(font.file, font.base64);
      doc.addFont(font.file, 'Inter', styleFor(font.weight));
    }
    embedded = Object.prototype.hasOwnProperty.call(doc.getFontList(), 'Inter');
  } catch (error) {
    console.error('[pdf] Inter embedding failed, falling back to Helvetica:', error);
    embedded = false;
  }

  return {
    embedded,
    set: (target: jsPDF, weight: FontWeight) => {
      if (embedded) {
        target.setFont('Inter', WEIGHT_TO_STYLE[weight]);
      } else {
        // Helvetica has no semibold; bold is the closest available.
        target.setFont('helvetica', weight === 'regular' ? 'normal' : 'bold');
      }
    },
    sanitize: (text: string) => sanitizeForPdf(text, embedded),
  };
}

/**
 * Characters that need replacing before they reach the page.
 *
 * Inter carries no arrows at all, which is what produced the "!³" in the old
 * export — the glyph was missing and the encoder emitted whatever landed at
 * that byte. The downwards-right arrow maps to nothing because the tables
 * indent those rows instead, as the brand spec asks.
 */
const SUBSTITUTIONS: Record<string, string> = {
  '↳': '', // ↳ — replaced by indentation at the call site
  '→': '—', // → em dash reads naturally mid-sentence
  '←': '—', // ←
  '≈': '~', // ≈
  '≤': '<=', // ≤
  '≥': '>=', // ≥
  '‰': '%', // ‰ — only ever appears as a typo for %
  ' ': ' ',
};

/** Latin-1 is the most a non-embedded Helvetica can encode safely. */
function isLatin1(codepoint: number): boolean {
  return (codepoint >= 0x20 && codepoint <= 0x7e) || (codepoint >= 0xa0 && codepoint <= 0xff);
}

export function sanitizeForPdf(text: string, embedded: boolean): string {
  if (!text) return '';

  let out = '';
  for (const char of text) {
    const cp = char.codePointAt(0);
    if (cp === undefined) continue;

    const substitute = SUBSTITUTIONS[char];
    if (substitute !== undefined) {
      out += substitute;
      continue;
    }

    const renderable = embedded ? INTER_CODEPOINTS.has(cp) : isLatin1(cp);
    if (renderable) {
      out += char;
      continue;
    }

    // Last resort: strip accents and other decorations to reach something the
    // font does have, rather than dropping the character outright.
    const decomposed = char
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .split('')
      .filter((c) => {
        const code = c.codePointAt(0);
        return code !== undefined && (embedded ? INTER_CODEPOINTS.has(code) : isLatin1(code));
      })
      .join('');
    out += decomposed;
  }

  // Collapse any double spaces a substitution introduced.
  return out.replace(/ {2,}/g, ' ');
}
