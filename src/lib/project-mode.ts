import { ProjectType } from '@/types';

/**
 * Everything that varies between the three ways a project can be analyzed,
 * in one place so the upload gate, the AI prompts, and the UI copy can't drift
 * apart as modes are added.
 */
export interface ModeConfig {
  type: ProjectType;
  /** Full name, e.g. for a page heading. */
  label: string;
  /** Badge-sized name. */
  shortLabel: string;
  /** One line explaining when an advisor picks this mode. */
  description: string;
  /** Fewest distinct vendors with active documents needed to analyze. */
  minVendors: number;
  /** Most distinct vendors allowed, or null for no limit. */
  maxVendors: number | null;
  /** Heading above the cost table on the analysis page. */
  tableHeading: string;
  /** Hint under the upload box. */
  uploadHint: string;
}

export const PROJECT_MODES: Record<ProjectType, ModeConfig> = {
  comparison: {
    type: 'comparison',
    label: 'Vendor Comparison',
    shortLabel: 'Comparison',
    description: 'Several vendors side by side, normalized to one headcount.',
    minVendors: 2,
    maxVendors: null,
    tableHeading: 'Side-by-Side Comparison',
    uploadHint: 'Upload a quote for each vendor you want to compare.',
  },
  standalone: {
    type: 'standalone',
    label: 'Standalone Proposal Review',
    shortLabel: 'Standalone',
    description:
      'One vendor, reviewed on its own merits — true cost, fine print, gaps, and where to push.',
    minVendors: 1,
    maxVendors: 1,
    tableHeading: 'Cost Breakdown',
    uploadHint:
      'Upload the quote to review. Add supporting documents (SOW, order form, email threads) under the same vendor.',
  },
  vs_incumbent: {
    type: 'vs_incumbent',
    label: 'Current vs. Proposed',
    shortLabel: 'vs. Incumbent',
    description:
      "Today's spend from invoices or the existing agreement, measured against proposed future cost.",
    minVendors: 2,
    maxVendors: null,
    tableHeading: 'Current vs. Proposed',
    uploadHint:
      'Upload invoices or the current agreement for the incumbent, plus the proposals being considered.',
  },
};

/** Coerce a stored or user-supplied value to a known mode, defaulting to comparison. */
export function normalizeProjectType(value: string | null | undefined): ProjectType {
  if (value === 'standalone' || value === 'vs_incumbent') return value;
  return 'comparison';
}

export function modeConfig(value: string | null | undefined): ModeConfig {
  return PROJECT_MODES[normalizeProjectType(value)];
}

/**
 * Check a project's active-vendor count against its mode.
 * Returns an advisor-facing error message, or null when the count is workable.
 */
export function vendorCountError(
  projectType: string | null | undefined,
  vendorCount: number
): string | null {
  const mode = modeConfig(projectType);

  if (vendorCount < mode.minVendors) {
    if (mode.type === 'standalone') {
      return 'Upload at least one document to review.';
    }
    if (mode.type === 'vs_incumbent') {
      return 'Upload the incumbent’s invoices or agreement plus at least one proposal before analyzing.';
    }
    // Wording preserved from the original comparison-only gate.
    return 'At least 2 vendors with active documents are required for comparison';
  }

  if (mode.maxVendors !== null && vendorCount > mode.maxVendors) {
    if (mode.type === 'standalone') {
      return (
        `A standalone review covers a single vendor, but ${vendorCount} vendors have active ` +
        'documents. Remove the extra vendors’ documents, or start a comparison project instead.'
      );
    }
    return `This project supports at most ${mode.maxVendors} vendor(s), but ${vendorCount} have active documents.`;
  }

  return null;
}

/**
 * Check that a vs-incumbent project knows which vendor is the baseline.
 * Returns an advisor-facing message, or null when the setup is workable.
 */
export function incumbentError(
  projectType: string | null | undefined,
  incumbentVendor: string | null | undefined,
  activeVendors: string[]
): string | null {
  if (normalizeProjectType(projectType) !== 'vs_incumbent') return null;

  const incumbent = incumbentVendor?.trim();
  if (!incumbent) {
    return 'Flag which vendor is the incumbent before analyzing.';
  }

  const match = activeVendors.some((v) => v.trim() === incumbent);
  if (!match) {
    return (
      `${incumbent} is flagged as the incumbent but has no active documents. ` +
      'Upload their invoices or current agreement, or pick a different incumbent.'
    );
  }

  if (activeVendors.length < 2) {
    return 'Upload at least one proposal to compare against the current spend.';
  }

  return null;
}
