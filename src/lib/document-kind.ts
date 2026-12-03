/**
 * What a document *is*, as opposed to what it's filed under.
 *
 * The three documentType values that existed before vs-incumbent mode all
 * describe forward-looking quotes. Comparing against an incumbent needs two
 * more: an invoice (what the client is actually billed today) and the current
 * agreement (the rates they're contracted to). Those read very differently, so
 * the parser is told which it's looking at.
 */
export type DocumentKind = 'proposal' | 'invoice' | 'agreement';

export interface DocumentTypeOption {
  value: string;
  label: string;
  kind: DocumentKind;
  /** Short note shown next to the option so advisors pick the right one. */
  hint?: string;
}

export const DOCUMENT_TYPE_OPTIONS: DocumentTypeOption[] = [
  { value: 'initial_quote', label: 'Initial Quote', kind: 'proposal' },
  { value: 'supplemental', label: 'Supplemental Info', kind: 'proposal' },
  { value: 'updated_quote', label: 'Updated/Revised Quote', kind: 'proposal' },
  {
    value: 'invoice',
    label: 'Invoice (current spend)',
    kind: 'invoice',
    hint: 'What the client is billed today',
  },
  {
    value: 'current_agreement',
    label: 'Current Agreement / Order Form',
    kind: 'agreement',
    hint: 'The rates they are contracted to',
  },
];

const KIND_BY_TYPE: Record<string, DocumentKind> = Object.fromEntries(
  DOCUMENT_TYPE_OPTIONS.map((o) => [o.value, o.kind])
);

export function documentKindOf(documentType: string | null | undefined): DocumentKind {
  return KIND_BY_TYPE[documentType || ''] || 'proposal';
}

/**
 * Decide how to read a vendor's documents when several are parsed together.
 *
 * Invoices win over an agreement, and an agreement over a quote: actual billed
 * spend is the most honest baseline for what the client pays today, and
 * contracted rates are the next best thing.
 */
export function mergedDocumentKind(documentTypes: (string | null | undefined)[]): DocumentKind {
  const kinds = documentTypes.map(documentKindOf);
  if (kinds.includes('invoice')) return 'invoice';
  if (kinds.includes('agreement')) return 'agreement';
  return 'proposal';
}
