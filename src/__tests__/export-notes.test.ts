/**
 * Tests for the note splitter that gives comparison notes their headline.
 *
 * Notes arrive as flat prose written by the model. The splitter has to find a
 * headline where one exists and, just as importantly, leave the note alone
 * where one does not — a note chopped mid-clause reads worse than a plain
 * bullet.
 */

import { describe, it, expect } from 'vitest';
import { splitNote } from '@/lib/export-pdf';

describe('splitNote', () => {
  it('splits a headline from the detail behind it', () => {
    const { headline, detail } = splitNote(
      'Headcount normalized to 600 across all three vendors. UKG quoted a Launch Quantity of 690 and Rippling priced on 575.'
    );
    expect(headline).toBe('Headcount normalized to 600 across all three vendors.');
    expect(detail).toBe('UKG quoted a Launch Quantity of 690 and Rippling priced on 575.');
  });

  it('keeps an imperative next step as its headline', () => {
    const { headline, detail } = splitNote(
      'Challenge UKG on the 690 Launch Quantity. Ask them to rebase the $56,000 fee on the actual 600 headcount.'
    );
    expect(headline).toBe('Challenge UKG on the 690 Launch Quantity.');
    expect(detail).toContain('$56,000');
  });

  it('splits when the detail opens with a figure rather than a word', () => {
    const { headline, detail } = splitNote(
      'Renewal uplift is capped at 8%. $202,850 of recurring spend makes that roughly $16,200 in year one.'
    );
    expect(headline).toBe('Renewal uplift is capped at 8%.');
    expect(detail.startsWith('$202,850')).toBe(true);
  });

  it('leaves a single-sentence note whole rather than inventing a split', () => {
    const note = 'ACA State Filing converted from monthly flat $104.17 x 12 = $1,250.04/yr.';
    const { headline, detail } = splitNote(note);
    expect(headline).toBe('');
    expect(detail).toBe(note);
  });

  it('does not treat a decimal or abbreviation as a sentence end', () => {
    // A naive split on "." would cut after "$1.00" or "Inc."
    const note = 'COBRA is billed at $1.00 per enrolled individual per month, per Acme Inc. terms.';
    expect(splitNote(note).headline).toBe('');
    expect(splitNote(note).detail).toBe(note);
  });

  it('refuses an over-long first sentence as a headline', () => {
    const long =
      'The contract locks pricing during the thirty-six month initial term but allows an eight percent per-annum increase after that at renewal, stated as a cap. That is above market.';
    const { headline, detail } = splitNote(long);
    expect(headline).toBe('');
    expect(detail).toBe(long);
  });

  it('handles empty and whitespace-only notes', () => {
    expect(splitNote('')).toEqual({ headline: '', detail: '' });
    expect(splitNote('   ')).toEqual({ headline: '', detail: '' });
  });

  it('trims surrounding whitespace', () => {
    const { headline, detail } = splitNote(
      '  Pricing is itemized per module.   This makes it easy to model dropping one.  '
    );
    expect(headline).toBe('Pricing is itemized per module.');
    expect(detail).toBe('This makes it easy to model dropping one.');
  });
});
