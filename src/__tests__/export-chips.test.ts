/**
 * Tests for the status chips in the cost tables.
 *
 * The chips are the only thing in a money column that is not money, so what
 * they mark has to be exactly right: a client reads a colour before they read
 * a word, and an amber chip around a settled price, or no chip at all around a
 * gap they will pay for elsewhere, misleads before anyone has read a line.
 */

import { describe, it, expect } from 'vitest';
import { chipFor } from '@/lib/export-pdf';
import {
  EXCLUDED_CHIP,
  INCLUDED_CHIP,
  NEUTRAL_CHIP,
  PENDING_CHIP,
  statusChip,
} from '@/lib/brand';

describe('statusChip', () => {
  it('maps each stored status to its own colour', () => {
    expect(statusChip('included')).toBe(INCLUDED_CHIP);
    expect(statusChip('included_in_bundle')).toBe(INCLUDED_CHIP);
    expect(statusChip('tbc')).toBe(PENDING_CHIP);
    expect(statusChip('not_included')).toBe(EXCLUDED_CHIP);
    expect(statusChip('na')).toBe(NEUTRAL_CHIP);
  });

  it('leaves a price unchipped', () => {
    expect(statusChip('currency')).toBeNull();
    expect(statusChip('hidden')).toBeNull();
    expect(statusChip(undefined)).toBeNull();
  });

  it('keeps unresolved and excluded visually distinct', () => {
    // Amber and orange are adjacent hues; if the text colours ever converge
    // the two states stop being tellable apart at 8pt.
    expect(PENDING_CHIP.text).not.toEqual(EXCLUDED_CHIP.text);
    expect(PENDING_CHIP.bg).not.toEqual(EXCLUDED_CHIP.bg);
  });
});

describe('chipFor', () => {
  it('reads the stored status in preference to the display string', () => {
    // An advisor can edit a display string to anything; the status is the
    // value the app itself set.
    expect(chipFor({ status: 'not_included', display: 'Included' })).toBe(EXCLUDED_CHIP);
  });

  it('never chips a value that carries a figure', () => {
    // A conditional rate is stored unconfirmed because its total depends on
    // headcount, but it is still a price. Wrapping it in a pending chip tells
    // the reader the opposite of what the cell says.
    expect(chipFor({ status: 'tbc', display: '$100 per employee' })).toBeNull();
    expect(chipFor({ status: 'currency', display: '$56,000' })).toBeNull();
  });

  it('falls back to the display string for rows written before statuses', () => {
    expect(chipFor({ display: 'Included in bundle' })).toBe(INCLUDED_CHIP);
    expect(chipFor({ display: 'To be confirmed' })).toBe(PENDING_CHIP);
    expect(chipFor({ display: 'Not included' })).toBe(EXCLUDED_CHIP);
    expect(chipFor({ display: 'N/A' })).toBe(NEUTRAL_CHIP);
  });

  it('recognises the vs-incumbent markers the delta rows produce', () => {
    expect(chipFor({ status: 'na', display: 'Baseline' })).toBe(NEUTRAL_CHIP);
    expect(chipFor({ status: 'na', display: 'Already implemented' })).toBe(NEUTRAL_CHIP);
    expect(chipFor({ status: 'tbc', display: 'To be confirmed' })).toBe(PENDING_CHIP);
  });

  it('ignores the asterisk that marks an unconfirmed figure', () => {
    expect(chipFor({ display: 'Included*' })).toBe(INCLUDED_CHIP);
  });

  it('leaves prose it does not recognise alone', () => {
    expect(chipFor({ display: 'Quoted separately by the broker' })).toBeNull();
    expect(chipFor({ display: '' })).toBeNull();
    expect(chipFor(undefined)).toBeNull();
  });
});
