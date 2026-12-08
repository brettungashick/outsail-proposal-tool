import Anthropic from '@anthropic-ai/sdk';
import {
  ParsedProposal,
  AnalysisResult,
  BenchmarkStat,
  ClarifyingQuestion,
  ComparisonTable,
  ProjectType,
  StandaloneReview,
  StandaloneReviewResult,
} from '@/types';
import { extractJsonPayload, repairTruncatedJson } from '@/lib/json-recovery';
import { DocumentKind } from '@/lib/document-kind';
import {
  BenchmarkContext,
  METRICS,
  extractDealMetrics,
  formatBenchmarkContext,
  formatMetricValue,
  formatSummary,
  verdictFor,
} from '@/lib/benchmark-context';

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || '',
});

const MODEL = 'claude-opus-4-8';

export function isApiKeyConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY;
  return !!key && key !== 'your-anthropic-api-key-here';
}

/**
 * Run a single Claude request over a stream.
 *
 * Streaming matters here for two reasons: it lets us ask for large
 * `max_tokens` without tripping the SDK's HTTP timeout, and it keeps the
 * serverless function's connection alive during long generations. We only need
 * the final message, so `finalMessage()` collects the stream for us.
 */
async function createMessage(params: {
  maxTokens: number;
  prompt: string;
}): Promise<Anthropic.Message> {
  const stream = anthropic.messages.stream({
    model: MODEL,
    max_tokens: params.maxTokens,
    messages: [{ role: 'user', content: params.prompt }],
  });
  return stream.finalMessage();
}

function messageText(message: Anthropic.Message): string {
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

interface JsonParseResult<T> {
  data: T;
  /** True when the response was truncated and we recovered a partial payload. */
  truncated: boolean;
}

function parseJsonResponse<T>(
  message: Anthropic.Message,
  label: string
): JsonParseResult<T> {
  const responseText = messageText(message);
  const payload = extractJsonPayload(responseText);

  try {
    return { data: JSON.parse(payload) as T, truncated: false };
  } catch (parseError) {
    const hitCap = message.stop_reason === 'max_tokens';
    console.error(
      `[claude] ${label}: could not parse response. length=${responseText.length} ` +
        `stop_reason=${message.stop_reason} error=${
          parseError instanceof Error ? parseError.message : parseError
        }`
    );

    const repaired = repairTruncatedJson(payload);
    if (repaired) {
      try {
        const data = JSON.parse(repaired) as T;
        console.warn(
          `[claude] ${label}: recovered a partial payload from a truncated response ` +
            `(${payload.length} → ${repaired.length} chars).`
        );
        return { data, truncated: true };
      } catch {
        // Fall through to the error below.
      }
    }

    if (hitCap) {
      throw new Error(
        `${label}: the AI response was cut off before it could be read. ` +
          `Try again, or reduce the amount of source text being analyzed.`
      );
    }
    throw parseError;
  }
}

/**
 * How to read the document, by kind. A quote states what the client *would*
 * pay; an invoice states what they *are* billed; an agreement states what they
 * are contracted to. Reading an invoice like a quote is how a one-off charge
 * ends up annualized into a phantom recurring cost.
 */
function parseIntro(vendorName: string, kind: DocumentKind): string {
  if (kind === 'invoice') {
    return `You are analyzing an INVOICE or billing statement from "${vendorName}" for services ALREADY DELIVERED. This is the client's CURRENT spend, not a quote for new business. Extract what they are actually being billed into a structured JSON format.`;
  }
  if (kind === 'agreement') {
    return `You are analyzing an EXECUTED AGREEMENT or order form with "${vendorName}" — the contract the client is on TODAY, not a new quote. Extract the contracted rates and terms into a structured JSON format.`;
  }
  return `You are analyzing an HRIS/HR Tech vendor proposal document from "${vendorName}". Extract all pricing and scope information into a structured JSON format.`;
}

function parseKindRules(kind: DocumentKind): string {
  if (kind === 'invoice') {
    return `
RULES SPECIFIC TO AN INVOICE:
- These are ACTUAL BILLED amounts. Record them as billed; do not treat them as list or contracted rates.
- Record the service period the invoice covers (e.g. "Invoice covers March 2026") in notableTerms, and the billed employee or seat count as headcount if it is stated.
- SEPARATE recurring charges from one-time ones. Setup fees, retroactive adjustments, late fees, one-off professional services and credits are NOT recurring: put them in implementationItems with isOneTime true, and note in rawText that they are historical charges rather than a forward cost.
- NEVER annualize a one-time charge. Only genuinely recurring lines annualize: a monthly recurring charge is × 12, and a per-employee line billed monthly is PEPM.
- If the invoice shows a credit or discount line, record it in discounts with the amount actually credited.
- If the same service appears on several invoices, use the most recent full period and note any change between periods in notableTerms — a rate that moved between invoices matters.`;
  }
  if (kind === 'agreement') {
    return `
RULES SPECIFIC TO AN EXECUTED AGREEMENT:
- These are CONTRACTED rates the client is on today, not a new offer.
- Capture the contract term, the end or renewal date, auto-renewal and the notice period required to cancel, and any annual escalator or uplift clause, in notableTerms. These determine what staying with this vendor actually costs next year, so do not omit them.
- Implementation and setup fees in an existing agreement have already been paid. Record them, but state in rawText that they are already incurred and not a future cost.
- If the agreement states a headcount tier, seat minimum or PEPM floor, record it in notableTerms — it sets the floor on current spend.`;
  }
  return '';
}

export async function parseProposal(
  rawText: string,
  vendorName: string,
  documentId: string,
  documentName: string,
  documentKind: DocumentKind = 'proposal'
): Promise<ParsedProposal> {
  const prompt = `${parseIntro(vendorName, documentKind)}

CRITICAL RULES:
- NEVER invent or assume data that is not explicitly stated in the document.
- If a value is unclear or missing, use null for numeric fields and "To be confirmed" for text fields.
- If a price range is given (e.g., "$5-$8 PEPM"), record BOTH the min and max values and set isRange to true.
- Extract exact dollar amounts as numbers.
- Note whether fees are monthly, annual, per-employee-per-month (PEPM), per-employee-per-year (PEPY), or flat fee.
- Pay close attention to what modules/services are included vs. what might be add-ons.
- Extract ALL discounts as structured objects with amounts. Look for: volume discounts, first-year discounts, multi-year discounts, waived fees, promotional pricing, percentage discounts, flat dollar discounts.
${parseKindRules(documentKind)}

DOCUMENT TEXT:
---
${rawText}
---

Return ONLY valid JSON matching this exact schema (no markdown, no explanation):
{
  "vendorName": "${vendorName}",
  "headcount": <number or null if not stated>,
  "contractTermMonths": <number or null>,
  "modules": [
    {
      "name": "<module name as stated in document>",
      "description": "<brief description>",
      "feeAmount": <number or null>,
      "feeType": "<PEPM|PEPY|monthly_flat|annual_flat|one_time|unknown>",
      "isRange": <boolean>,
      "rangeMin": <number or null>,
      "rangeMax": <number or null>,
      "rawText": "<exact relevant text from document>"
    }
  ],
  "implementationItems": [
    {
      "name": "<item name>",
      "amount": <number or null>,
      "feeType": "<one_time|monthly|annual|unknown>",
      "isOneTime": true,
      "isRecurring": false,
      "rawText": "<exact relevant text>",
      "isRange": <boolean>,
      "rangeMin": <number or null>,
      "rangeMax": <number or null>
    }
  ],
  "serviceItems": [
    {
      "name": "<service name>",
      "amount": <number or null>,
      "feeType": "<PEPM|PEPY|monthly_flat|annual_flat|per_event|unknown>",
      "isOneTime": false,
      "isRecurring": true,
      "rawText": "<exact relevant text>",
      "isRange": <boolean>,
      "rangeMin": <number or null>,
      "rangeMax": <number or null>
    }
  ],
  "discounts": [
    {
      "id": "<unique-id like discount_1>",
      "name": "<discount name, e.g. 'First Year Discount', 'Volume Discount'>",
      "amount": <annual dollar amount of the discount as a positive number, or null if unclear>,
      "type": "<percentage|flat|unknown>",
      "percentageValue": <percentage as a number, e.g. 10 for 10%, or null>,
      "rawText": "<exact relevant text from document>",
      "appliesToYear": <null for all years, 1 for first year only, etc.>
    }
  ],
  "notableTerms": ["<notable term or condition>"],
  "unknowns": ["<anything unclear or potentially missing>"]
}`;

  // A detailed proposal easily produces more than 4k tokens of JSON — the old
  // ceiling — and a truncated response is unparseable, which dropped the whole
  // vendor from the analysis. Streaming lets us give it real headroom.
  const message = await createMessage({ maxTokens: 32000, prompt });

  const { data, truncated } = parseJsonResponse<Omit<ParsedProposal, 'documentId' | 'documentName'>>(
    message,
    `Parsing ${vendorName}${documentKind === 'proposal' ? '' : ` (${documentKind})`}`
  );

  const parsed: ParsedProposal = {
    ...data,
    documentId,
    documentName,
  };

  // Normalize the collections the rest of the pipeline iterates over — a
  // recovered partial payload may be missing the tail-end arrays entirely.
  parsed.modules = parsed.modules || [];
  parsed.implementationItems = parsed.implementationItems || [];
  parsed.serviceItems = parsed.serviceItems || [];
  parsed.discounts = parsed.discounts || [];
  parsed.notableTerms = parsed.notableTerms || [];
  parsed.unknowns = parsed.unknowns || [];

  if (truncated) {
    parsed.unknowns.push(
      'The AI extraction for this vendor was cut off, so some line items may be missing. ' +
        'Review this vendor against the source document before sharing the comparison.'
    );
  }

  return parsed;
}

/**
 * Post-AI validation: fix range midpoints, flag PEPM sanity issues,
 * and ensure discount amounts are negative.
 */
function validateAndFixComparison(
  result: AnalysisResult,
  parsedProposals: ParsedProposal[],
  targetHeadcount: number | null
): void {
  const table = result.comparisonTable;

  // Build a lookup of parsed PEPM rates per vendor for sanity checking
  const vendorPepmRates: Record<string, { name: string; annual: number }[]> = {};
  for (const proposal of parsedProposals) {
    const rates: { name: string; annual: number }[] = [];
    const hc = targetHeadcount || proposal.headcount || 100;
    for (const mod of proposal.modules) {
      if (mod.feeType === 'PEPM' && mod.feeAmount !== null) {
        rates.push({ name: mod.name, annual: mod.feeAmount * hc * 12 });
      } else if (mod.isRange && mod.rangeMin !== null && mod.rangeMax !== null) {
        const midpoint = (mod.rangeMin + mod.rangeMax) / 2;
        if (mod.feeType === 'PEPM') {
          rates.push({ name: mod.name, annual: midpoint * hc * 12 });
        }
      }
    }
    vendorPepmRates[proposal.vendorName] = rates;
  }

  for (const section of table.sections) {
    for (const row of section.rows) {
      for (let vi = 0; vi < table.vendors.length; vi++) {
        const val = row.values[vi];
        if (!val) continue;

        // Fix: Ensure discount amounts are negative
        if (row.isDiscount && val.amount !== null && val.amount > 0) {
          val.amount = -val.amount;
          val.display = `-$${Math.abs(val.amount).toLocaleString('en-US')}`;
          if (!val.note) val.note = 'Sign corrected to negative';
        }
      }
    }
  }

  // Log PEPM sanity warnings (server-side only, helps debugging "weird numbers")
  for (let vi = 0; vi < table.vendors.length; vi++) {
    const vendorName = table.vendors[vi];
    const expectedRates = vendorPepmRates[vendorName] || [];
    if (expectedRates.length === 0) continue;

    const softwareSection = table.sections.find(s => s.name === 'Software Fees (Recurring)');
    if (!softwareSection) continue;

    const subtotalRow = softwareSection.rows.find(r => r.isSubtotal);
    if (!subtotalRow || subtotalRow.values[vi]?.amount === null) continue;

    const aiSubtotal = subtotalRow.values[vi].amount!;
    const expectedTotal = expectedRates.reduce((s, r) => s + r.annual, 0);

    // If the AI subtotal is dramatically different from our expected PEPM-based total, log a warning
    if (expectedTotal > 0 && (aiSubtotal < expectedTotal * 0.08 || aiSubtotal > expectedTotal * 13)) {
      console.warn(
        `[PEPM sanity check] ${vendorName}: AI subtotal $${aiSubtotal} vs expected ~$${Math.round(expectedTotal)} ` +
        `(${expectedRates.length} PEPM items × ${targetHeadcount || '?'} employees × 12 months). ` +
        `Possible annualization error.`
      );
    }
  }
}

function medianHeadcount(parsedProposals: ParsedProposal[]): number | null {
  const headcounts = parsedProposals
    .map((p) => p.headcount)
    .filter((h): h is number => h !== null);
  if (headcounts.length === 0) return null;
  headcounts.sort((a, b) => a - b);
  const mid = Math.floor(headcounts.length / 2);
  return headcounts.length % 2 === 0
    ? Math.round((headcounts[mid - 1] + headcounts[mid]) / 2)
    : headcounts[mid];
}

/** The standardization rules shared by first-pass generation and feedback revisions. */
function comparisonRules(targetHeadcount: number | null): string {
  return `CRITICAL RULES:
- NEVER hallucinate or fill in gaps that are not found in the parsed data below. If something is missing, set amount to null, display to "To be confirmed", and isConfirmed to false.
- When a price range was given (isRange: true), you MUST calculate the midpoint: (rangeMin + rangeMax) / 2, then use that as the base rate for annualization. Example: "$5-$8 PEPM" → midpoint $6.50 PEPM → $6.50 × headcount × 12 = annual amount. Note the range and midpoint in standardizationNotes.
- ${targetHeadcount ? `Normalize all per-employee pricing to ${targetHeadcount} employees. If a vendor quoted a different headcount, scale proportionally and note it.` : 'Headcount was not consistently specified. Note this and use the amounts as-is.'}
- ALL recurring fee amounts MUST be expressed as ANNUAL totals. If a vendor quotes PEPM (per employee per month), multiply: PEPM × headcount × 12. VERIFY YOUR MATH: for example, $10 PEPM × 500 employees × 12 months = $60,000/year (NOT $5,000, NOT $6,000). If a vendor quotes a monthly flat fee, multiply × 12. The "amount" field for every recurring row must be the annual dollar cost. Implementation fees are one-time and should NOT be annualized. Note any PEPM-to-annual or monthly-to-annual conversions in standardizationNotes, showing the calculation (e.g., "$10 PEPM × 500 × 12 = $60,000").
- Do NOT combine or add pricing that isn't explicitly found. Each cell should map to specific data from the proposals.
- Include a "Discounts" section with each vendor's discounts. Mark discount rows with "isDiscount": true. Each discount row should have a unique id starting with "discount_".`;
}

/** The output schema and section guidance shared by generation and revisions. */
function comparisonSchema(vendorNames: string[], targetHeadcount: number | null): string {
  return `BUILD A COMPARISON with the following structure. Return ONLY valid JSON (no markdown, no explanation):

{
  "comparisonTable": {
    "vendors": ${JSON.stringify(vendorNames)},
    "normalizedHeadcount": ${targetHeadcount || 'null'},
    "sections": [
      {
        "name": "Software Fees (Recurring)",
        "rows": [
          {
            "id": "<unique-id>",
            "label": "<module category>",
            "values": [
              {
                "amount": <number or null>,
                "display": "<MUST be one of exactly 5 states: '$X,XXX' (dollar amount only, NO /yr suffix), 'Included in bundle' (module included but priced elsewhere), 'Not included' (definitely not in this vendor's offering), 'To be confirmed' (unclear if included), or 'Hidden' (included in bundle or removed for standardization)>",
                "note": "<any note about this value, e.g. 'Midpoint of $5-$8 PEPM' or 'Scaled from 100 to ${targetHeadcount} employees' or null>",
                "citation": {
                  "documentId": "<doc id>",
                  "documentName": "<doc name>",
                  "vendorName": "<vendor>",
                  "excerpt": "<relevant text from raw source>"
                },
                "isConfirmed": <boolean - false if "To be confirmed">
              }
            ]
          }
        ]
      },
      {
        "name": "Implementation Fees (One-Time)",
        "rows": [<similar structure>]
      },
      {
        "name": "Service Fees (Recurring)",
        "rows": [<similar structure>]
      },
      {
        "name": "Discounts",
        "rows": [
          {
            "id": "discount_<vendor>_<index>",
            "label": "<discount name>",
            "isDiscount": true,
            "values": [
              {
                "amount": <negative number representing the discount, or null if vendor has no such discount>,
                "display": "<formatted negative $ amount like '-$1,200' or 'N/A'>",
                "note": "<e.g. '10% first-year discount' or null>",
                "citation": <citation object or null>,
                "isConfirmed": <boolean>
              }
            ]
          }
        ]
      },
      {
        "name": "Totals",
        "rows": [
          {"id": "year1_before_discounts", "label": "Year 1 (Before Discounts)", "values": [...], "isSubtotal": true},
          {"id": "year1_discounts", "label": "Year 1 Discounts", "values": [...], "isDiscount": true},
          {"id": "year1", "label": "Year 1 Total (After Discounts)", "values": [...], "isSubtotal": true},
          {"id": "year2", "label": "Year 2 Total", "values": [...], "isSubtotal": true},
          {"id": "year3", "label": "Year 3 Total", "values": [...], "isSubtotal": true},
          {"id": "total3yr", "label": "3-Year Total", "values": [...], "isSubtotal": true}
        ]
      }
    ]
  },
  "standardizationNotes": [
    "<adjustment made for apples-to-apples comparison, written as a headline then the detail>"
  ],
  "vendorNotes": {
    "${vendorNames[0]}": ["<vendor-specific discrepancy, gap or unknown, written as a headline then the detail>"],
    ${vendorNames.slice(1).map((v) => `"${v}": ["<vendor-specific discrepancy, gap or unknown, written as a headline then the detail>"]`).join(',\n    ')}
  },
  "nextSteps": [
    "<action for the client, written as a headline then the detail>"
  ],
  "citations": [
    {
      "documentId": "<doc id>",
      "documentName": "<doc name>",
      "vendorName": "<vendor>",
      "excerpt": "<relevant source text>"
    }
  ]
}

CONSENSUS MODULE CATEGORIES (map vendor modules to these):
- Core HR (bundle: HRIS, time-off, document management, employee self-service, org chart)
- Payroll
- Benefits Administration
- Onboarding
- Time & Attendance
- ATS / Recruiting (include only if at least one vendor has it)
- LMS / Learning (include only if at least one vendor has it)
- Performance Management (include only if at least one vendor has it)
- Compensation Management (include only if at least one vendor has it)

For Software Fees, add a "Software Subtotal" row at the end (isSubtotal: true).
If any module was originally quoted as PEPM, add an informational row AFTER it showing the per-employee rate: set "isPepm": true, label like "↳ $X.XX PEPM", amount to null, display to the PEPM rate string. These PEPM rows are for reference only and excluded from subtotals.

For Implementation Fees, break out into as much detail as possible. Common implementation line items include:
- Total Implementation / Base Implementation Fee
- General Ledger (GL) Integration
- Carrier Feeds / Benefits Carrier Connections
- 401(k) Integration
- Additional Integrations (specify which if known)
- Historical Data Conversion / Data Migration
- Project Management
- Training / Administrator Training
- Open Enrollment Support
Do NOT lump everything into a single "Total Implementation" row if the vendor provides line-item detail. Use "Not included" for items a vendor doesn't offer, "To be confirmed" for unclear items.

For Service Fees, break out into detail. Common recurring service fees include:
- End-of-Year Tax Filing / W-2 Processing
- COBRA Administration
- HSA/FSA Administration
- Managed Services / HR Outsourcing (if applicable)
- Integration Maintenance / Ongoing Support Fees
- ACA Compliance / Reporting
These vary widely — some vendors bundle tax filing into payroll, others charge separately. Use "Included in bundle" when it's part of another fee. Only include rows where at least one vendor has data.

Only include rows where at least one vendor has data.

For Discounts section:
- Include each unique discount found across all vendors.
- Use negative amounts for discounts.
- If a vendor does not have a particular discount, set amount to null and display to "N/A".
- CRITICAL: Classify each discount by timeframe. If the parsed proposal's appliesToYear === 1, or the discount mentions "first year", "one-time", "signing bonus", or "implementation discount", include "Year 1" or "First Year" in the discount row LABEL (e.g., "First Year Discount - 10%") AND in the note field. If the discount is recurring/ongoing, do NOT use year-specific language. This is critical because the system uses keyword detection on labels and notes to filter which discounts apply to Year 2 and Year 3.

For Totals:
- Year 1 (Before Discounts) = Annual Software Subtotal + Annual Service Fees + Implementation Fees
- Year 1 Discounts = Sum of all applicable Year 1 discounts (as negative number)
- Year 1 Total = Year 1 (Before Discounts) + Year 1 Discounts
- Year 2 = Annual Software Subtotal + Annual Service Fees + RECURRING discounts only (exclude first-year-only discounts, no implementation fees)
- Year 3 = Same as Year 2 (recurring costs only, no first-year discounts, no implementation fees)
- 3-Year Total = Year 1 + Year 2 + Year 3

If any component of a total is "To be confirmed", mark the total as "To be confirmed" too and note which components are missing.

HOW TO WRITE standardizationNotes, vendorNotes AND nextSteps:
- Each entry is ONE string of two parts: a short headline sentence under 110 characters that states the point, then one or two sentences of detail carrying the figures behind it. The export renders the first sentence as a bold heading and the rest as supporting text, so the first sentence must stand alone and the rest must still read as a complete thought.
- The headline must say something specific. "Headcount was normalized" is useless; "Headcount normalized to 600 across all three vendors" is not. Never open with filler like "Note that", "Please be aware" or "It should be mentioned".
- Put the numbers in the detail, not the headline: which figure moved, from what to what, and what it means for the comparison.
- For nextSteps, open with the imperative action ("Challenge UKG on the 690 Launch Quantity."), then say what to ask for and the figure at stake.
- Do not restate a row the table already shows unless you are explaining why it is not comparable. Every entry should tell the reader something the table alone does not.`;
}

/**
 * Request a full comparison, retrying once with a terser prompt on truncation.
 *
 * The comparison is the largest response in the pipeline — every cell carries
 * a note and a citation excerpt — so it gets the most headroom. A partially
 * recovered table is not safe to show (the Totals section is written last and
 * would go missing), so on truncation we retry once asking for terser prose
 * rather than accepting whatever came back.
 */
async function requestComparison<T extends AnalysisResult>(
  prompt: string,
  label: string,
  tooLongMessage: string
): Promise<T> {
  const terseRetryPrompt = `${prompt}

IMPORTANT: A previous attempt at this response was cut off because it ran too long. Produce the same structure, but keep every "excerpt" and "rawText" value under 150 characters, keep each "note" to one short sentence, and include at most 8 entries in the top-level "citations" array. Brevity applies to the prose fields only — do NOT drop any sections, rows, or vendors.`;

  const attempts = [prompt, terseRetryPrompt];

  for (let attempt = 0; attempt < attempts.length; attempt++) {
    const isLastAttempt = attempt === attempts.length - 1;
    const message = await createMessage({ maxTokens: 64000, prompt: attempts[attempt] });

    try {
      const parsed = parseJsonResponse<T>(message, label);
      if (parsed.truncated) {
        if (!isLastAttempt) continue;
        throw new Error(tooLongMessage);
      }
      return parsed.data;
    } catch (error) {
      if (!isLastAttempt) {
        console.warn(`[claude] ${label} attempt failed, retrying with a terser prompt:`, error);
        continue;
      }
      throw error;
    }
  }

  // Unreachable — the final attempt either returns or throws.
  throw new Error(`${label} failed.`);
}

export async function generateComparison(
  parsedProposals: ParsedProposal[],
  advisorContext?: string
): Promise<AnalysisResult> {
  const vendorNames = parsedProposals.map((p) => p.vendorName);
  const targetHeadcount = medianHeadcount(parsedProposals);

  const prompt = `You are building a standardized comparison of HRIS/HR Tech vendor proposals for a client evaluation. You have ${parsedProposals.length} parsed proposals from these vendors: ${vendorNames.join(', ')}.

${comparisonRules(targetHeadcount)}

PARSED PROPOSALS:
${JSON.stringify(parsedProposals, null, 2)}
${advisorContext ? `\n${advisorContext}\n\nIMPORTANT: Use the advisor's clarifications above to resolve ambiguities, fill in missing data, and adjust your analysis accordingly. The advisor has domain expertise — prioritize their input over assumptions.\n` : ''}
${comparisonSchema(vendorNames, targetHeadcount)}`;

  const result = await requestComparison<AnalysisResult>(
    prompt,
    'Building the comparison',
    'The comparison was too long for the AI to finish. Shorten the answers on the ' +
      'review step (upload long documents as supplemental files instead of pasting ' +
      'their text) and finalize again.'
  );

  validateAndFixComparison(result, parsedProposals, targetHeadcount);
  return result;
}

/**
 * Normalize the incumbent column after generation.
 *
 * Done in code rather than trusted to the model, because the Year 1 delta is
 * only honest if the incumbent carries no implementation cost: those fees were
 * paid years ago and are not part of the forward decision.
 */
function normalizeIncumbentTable(result: AnalysisResult, incumbentIndex: number): void {
  const table = result.comparisonTable;
  table.incumbentIndex = incumbentIndex;
  if (table.incumbentUpliftY2 === undefined) table.incumbentUpliftY2 = 0;
  if (table.incumbentUpliftY3 === undefined) table.incumbentUpliftY3 = 0;

  const implementation = table.sections?.find(
    (s) => s.name === 'Implementation Fees (One-Time)'
  );
  if (!implementation) return;

  for (const row of implementation.rows) {
    const cell = row.values?.[incumbentIndex];
    if (!cell) continue;
    // A row the model explicitly flagged as a new forward cost is left alone.
    if (row.label.toLowerCase().includes('re-implementation')) continue;

    cell.amount = null;
    cell.display = 'Already implemented';
    cell.status = 'na';
    cell.isConfirmed = true;
    if (!cell.note) cell.note = 'Paid under the existing contract — not a forward cost';
  }

  // Drop any "vs. current" rows the model invented; the app computes those, and
  // two sources of truth for the same row would diverge on the first edit.
  const totals = table.sections?.find((s) => s.name === 'Totals');
  if (totals) {
    totals.rows = totals.rows.filter(
      (r) => !r.id.startsWith('delta_') && !/vs\.?\s*current/i.test(r.label)
    );
  }
}

/**
 * Compare what a client pays today against what they have been offered.
 *
 * The incumbent's figures come from invoices or their existing agreement, so
 * the column means something different from the others: it is a run-rate, not
 * an offer, and it carries no implementation cost. The per-year differences are
 * computed by the recalculation engine rather than written here.
 */
export async function generateIncumbentComparison(
  parsedProposals: ParsedProposal[],
  incumbentVendor: string,
  advisorContext?: string
): Promise<AnalysisResult> {
  const incumbentIndex = parsedProposals.findIndex((p) => p.vendorName === incumbentVendor);
  if (incumbentIndex < 0) {
    throw new Error(
      `The incumbent "${incumbentVendor}" has no parsed documents, so there is nothing to compare against.`
    );
  }

  const vendorNames = parsedProposals.map((p) => p.vendorName);
  const challengers = vendorNames.filter((_, i) => i !== incumbentIndex);
  const targetHeadcount = medianHeadcount(parsedProposals);

  const prompt = `You are comparing an HRIS/HR Tech client's CURRENT vendor spend against the alternatives they are considering.

The baseline vendor is "${incumbentVendor}" — the incumbent the client uses today. Its parsed data comes from invoices and/or their existing agreement, so it represents what they ALREADY PAY, not a new offer. The other vendor(s) — ${challengers.join(', ')} — are PROPOSALS for a future state.

${comparisonRules(targetHeadcount)}

RULES SPECIFIC TO A CURRENT-VS-PROPOSED COMPARISON:
- The incumbent's recurring figures are the client's CURRENT annual run-rate. Annualize them exactly as you would a quote (monthly × 12, PEPM × headcount × 12) so the columns are comparable.
- The incumbent has ALREADY IMPLEMENTED. For every row in "Implementation Fees (One-Time)", the incumbent's cell must have amount null and display "Already implemented". Do NOT put a dollar figure there even if an old agreement records what was once paid — it is sunk, and including it would understate the cost of switching.
- The one exception: if the incumbent faces a genuinely NEW one-time cost to continue (a forced re-implementation, migration or version upgrade), add a row whose label begins with "Re-implementation" and explain it in the note.
- Implementation fees for the CHALLENGERS are real forward costs and must be priced normally. Switching costs belong to them, not to the incumbent.
- If the incumbent's agreement states an annual escalator or uplift, report the percentage in standardizationNotes AND in the incumbent's vendorNotes. Do NOT bake it into the Year 1 figure — the advisor applies it as a renewal assumption.
- In vendorNotes for "${incumbentVendor}", state what the baseline is built from: which invoice period(s) or which contracted rates, plus anything that makes the run-rate uncertain — partial periods, one-off charges excluded, or a rate that changed between invoices.
- Where the incumbent's invoices show a service the challengers did not price (or the reverse), keep the row and mark the missing side "To be confirmed" rather than dropping it. A service the client pays for today and no proposal covers is exactly what this comparison exists to surface.
- Set "incumbentIndex" to ${incumbentIndex} in the comparisonTable.
- Do NOT create any "Δ vs. current", "Difference", "Savings" or similar comparison rows. The application computes those from your totals; writing your own would conflict with them.

PARSED DATA (vendor at index ${incumbentIndex}, "${incumbentVendor}", is the incumbent):
${JSON.stringify(parsedProposals, null, 2)}
${advisorContext ? `\n${advisorContext}\n\nIMPORTANT: Use the advisor's clarifications above to resolve ambiguities, fill in missing data, and adjust your analysis accordingly. The advisor has domain expertise — prioritize their input over assumptions.\n` : ''}
${comparisonSchema(vendorNames, targetHeadcount)}

Add "incumbentIndex": ${incumbentIndex} as a key inside "comparisonTable", alongside "vendors" and "normalizedHeadcount".`;

  const result = await requestComparison<AnalysisResult>(
    prompt,
    'Building the current-vs-proposed comparison',
    'The comparison was too long for the AI to finish. Shorten the answers on the ' +
      'review step (upload long documents as supplemental files instead of pasting ' +
      'their text) and finalize again.'
  );

  validateAndFixComparison(result, parsedProposals, targetHeadcount);
  normalizeIncumbentTable(result, incumbentIndex);
  return result;
}

/**
 * The review layer that carries a standalone analysis.
 *
 * With no second vendor to compare against, the table alone says little — the
 * value is in explaining what the quote really costs over three years, what
 * the fine print does to that number, what a complete quote would contain that
 * this one doesn't, and where there is room to push.
 */
function standaloneReviewSchema(vendorName: string, hasBenchmarks: boolean): string {
  return `ADD one more top-level key, "review", alongside the keys above. This is the most important part of a standalone review:

"review": {
  "costNuances": [
    {
      "id": "nuance_1",
      "title": "<short, specific headline, e.g. '7% annual uplift from Year 2'>",
      "detail": "<2-4 sentences: what the contract says, and what it does to the cost the client would actually pay>",
      "severity": "<high|medium|low — high if it materially changes cost or locks the client in>",
      "citation": { "documentId": "<doc id>", "documentName": "<doc name>", "vendorName": "${vendorName}", "excerpt": "<the exact clause or line>" },
      "estimatedValue": <annual dollar impact as a number, or null if it cannot be computed from the quote>
    }
  ],
  "missingItems": [
    {
      "id": "missing_1",
      "title": "<the absent line item, e.g. 'Benefits carrier feeds not priced'>",
      "detail": "<why its absence matters and what it typically costs, flagged as an estimate>",
      "severity": "<high|medium|low>",
      "citation": null,
      "estimatedValue": <typical dollar cost if you can state a defensible range midpoint, else null>
    }
  ],
  "negotiationLevers": [
    {
      "id": "lever_1",
      "title": "<the specific ask, e.g. 'Cap annual uplift at 3%'>",
      "detail": "<how to ask, and the number from this quote that justifies it>",
      "severity": "<high|medium|low — rank by likely savings, high first>",
      "citation": <citation object or null>,
      "estimatedValue": <annual dollars the ask is worth, or null>
    }
  ],
  "benchmarks": [
    {
      "metric": "<Effective PEPM | Implementation (one-time) | Year 1 total | 3-year total>",
      "thisQuote": "<this quote's figure, formatted, e.g. '$14.20'>",
      "benchmark": "<the comparable figure from the benchmark data, e.g. 'median $11.40, range $9.10–$13.75 (n=6)'>",
      "verdict": "<above_market|in_range|below_market|no_data>",
      "detail": "<one or two sentences on what the gap means for this client>"
    }
  ]
}

RULES FOR THE REVIEW:
- costNuances: look for auto-renewal and the notice window to cancel, annual uplift/escalator clauses, PEPM floors or headcount minimums (the client pays for N seats even when below), contract term and early-termination terms, exactly what a bundled or "included" line actually covers, overage and out-of-scope rates, whether implementation is fixed-fee or time-and-materials, invoicing and payment timing, and any data-export or offboarding fee. Report ONLY what the document supports. If the quote is silent on something that matters, that belongs in missingItems, not here.
- missingItems: measure this quote against what a complete HRIS/payroll quote contains. Commonly absent and expensive later: benefits carrier feeds, GL/accounting integration, 401(k) integration, historical data conversion, year-end tax filing and W-2s, COBRA and ACA administration, open-enrollment support, administrator training, sandbox/test environment, custom reports, and ongoing integration maintenance. Only list items genuinely absent from or unpriced in this quote. Say plainly when a cost figure is a general estimate rather than something the vendor quoted.
- negotiationLevers: every lever must cite a number from this quote. Rank high severity first by likely savings. Prefer concrete, winnable asks (waive or cap the uplift, convert a one-time fee to bundled, extend the discount beyond Year 1, cap implementation at a fixed fee, add a termination-for-convenience window) over generic advice like "negotiate harder".
- Generate 3-8 entries for each of costNuances, missingItems and negotiationLevers. If a category genuinely has nothing to report, return an empty array rather than padding it.
- NEVER invent a contract term that is not in the source document, and never state a benchmark figure that is not in the benchmark data below.
${
  hasBenchmarks
    ? `- benchmarks: the application recomputes "metric", "thisQuote", "benchmark" and "verdict" from the figures below after you reply, so those four fields are placeholders — spend your effort on "detail". Write one entry per metric named in the BENCHMARK DATA block, using that block's exact metric labels so the two line up.
- Every benchmark figure is PER EMPLOYEE, so company size is already accounted for. Never compare raw totals, and never quote a figure that is not in the block.
- In "detail", say what the gap means for this client in one or two sentences: why this quote sits where it does, and what it would take to move. Keep the peer set anonymous — "comparable deals" or "past quotes for this vendor", never client names.`
    : '- benchmarks: there is no benchmark data for this quote, so return a single entry with metric "Software PEPM", verdict "no_data", and a detail explaining that this firm has no comparable completed deals on file yet. Do NOT invent market figures from general knowledge.'
}`;
}

/**
 * Review a single vendor's quote on its own merits.
 *
 * Produces the same cost table shape as a comparison (one column, so the
 * recalculation engine, editing, exports and sharing all work unchanged) plus
 * the standalone review layer.
 */
export async function generateStandaloneReview(
  parsedProposal: ParsedProposal,
  options: { advisorContext?: string; benchmarks?: BenchmarkContext } = {}
): Promise<StandaloneReviewResult> {
  const { advisorContext, benchmarks } = options;
  const benchmarkContext = benchmarks ? formatBenchmarkContext(benchmarks) : '';
  const vendorName = parsedProposal.vendorName;
  const targetHeadcount = medianHeadcount([parsedProposal]);
  const hasBenchmarks = !!benchmarkContext?.trim();

  const prompt = `You are an expert HRIS/HR Tech advisor reviewing a SINGLE vendor quote from "${vendorName}" for a client. The client is not running a competitive process — they have one quote in hand and need to understand what it really costs, what the fine print does to that number, what it leaves out, and where they can push back.

${comparisonRules(targetHeadcount)}

PARSED PROPOSAL:
${JSON.stringify(parsedProposal, null, 2)}
${advisorContext ? `\n${advisorContext}\n\nIMPORTANT: Use the advisor's clarifications above to resolve ambiguities, fill in missing data, and adjust your analysis accordingly. The advisor has domain expertise — prioritize their input over assumptions.\n` : ''}${hasBenchmarks ? `\n${benchmarkContext}\n` : ''}
${comparisonSchema([vendorName], targetHeadcount)}

${standaloneReviewSchema(vendorName, hasBenchmarks)}

NOTE ON THE SINGLE-VENDOR TABLE: there is only one vendor, so every "values" array has exactly one entry. Build the same sections you would for a comparison — the client still needs annualized software fees, a full implementation breakdown, recurring service fees, discounts and three-year totals. Where the quote says nothing about a line item, use "To be confirmed" and raise it in the review rather than omitting the row silently.

For "vendorNotes", use "${vendorName}" as the only key and record discrepancies, gaps and unknowns found in the quote.`;

  const result = await requestComparison<StandaloneReviewResult>(
    prompt,
    'Building the standalone review',
    'The review was too long for the AI to finish. Shorten the answers on the ' +
      'review step (upload long documents as supplemental files instead of pasting ' +
      'their text) and finalize again.'
  );

  validateAndFixComparison(result, [parsedProposal], targetHeadcount);
  normalizeStandaloneReview(result);
  if (benchmarks) reconcileBenchmarks(result, benchmarks);
  return result;
}

/**
 * Replace the benchmark figures with ones computed from the generated table.
 *
 * The model is good at saying what a gap means and bad at dividing a total by
 * a headcount, so it writes the interpretation and the server writes the
 * numbers. Running the same extractor over this quote that produced the peer
 * figures also guarantees both sides are measured on identical terms.
 */
function reconcileBenchmarks(result: StandaloneReviewResult, context: BenchmarkContext): void {
  const subject = extractDealMetrics(result.comparisonTable)[0];
  if (!subject) return;

  const byLabel = new Map(
    result.review.benchmarks.map((b) => [(b.metric || '').toLowerCase().trim(), b])
  );

  const reconciled: BenchmarkStat[] = [];
  for (const def of METRICS) {
    const summary = context.summaries.find((s) => s.key === def.key) ?? null;
    const value = def.of(subject);
    // Nothing to show when neither side has a figure.
    if (summary === null && value === null) continue;

    const existing = byLabel.get(def.label.toLowerCase());
    reconciled.push({
      metric: def.label,
      thisQuote: value === null ? 'Not available' : formatMetricValue(value, def.unit),
      benchmark: summary ? `${formatSummary(summary)} (${context.basisLabel})` : 'No comparables',
      verdict: verdictFor(value, summary),
      detail: existing?.detail || '',
    });
  }

  if (reconciled.length > 0) result.review.benchmarks = reconciled;
}

/** Guarantee the review blocks exist and are arrays, whatever the model returned. */
function normalizeStandaloneReview(result: StandaloneReviewResult): void {
  const review = result.review || ({} as StandaloneReview);
  result.review = {
    costNuances: Array.isArray(review.costNuances) ? review.costNuances : [],
    missingItems: Array.isArray(review.missingItems) ? review.missingItems : [],
    negotiationLevers: Array.isArray(review.negotiationLevers) ? review.negotiationLevers : [],
    benchmarks: Array.isArray(review.benchmarks) ? review.benchmarks : [],
  };
}

export interface RevisionResult extends AnalysisResult {
  changeSummary: string[];
}

/** Drop audit trails before sending a table back to the model — they're noise to it. */
function stripAuditData(table: ComparisonTable): ComparisonTable {
  const { auditLog: _auditLog, ...rest } = table;
  void _auditLog;
  return {
    ...rest,
    sections: rest.sections.map((section) => ({
      ...section,
      rows: section.rows.map((row) => ({
        ...row,
        values: row.values.map((value) => {
          const { audit: _audit, ...cell } = value;
          void _audit;
          return cell;
        }),
      })),
    })),
  };
}

/**
 * Regenerate a completed analysis from free-text advisor feedback.
 *
 * The current analysis (including the advisor's manual table edits) is the
 * baseline: the model is told to copy everything the feedback doesn't touch.
 * It can still drift, which is why callers diff the result before saving it.
 */
export async function reviseComparison(params: {
  parsedProposals: ParsedProposal[];
  advisorContext?: string;
  current: AnalysisResult;
  feedback: string;
  priorFeedback?: string[];
}): Promise<RevisionResult> {
  const { parsedProposals, advisorContext, current, feedback, priorFeedback = [] } = params;
  const vendorNames = current.comparisonTable.vendors;
  const targetHeadcount =
    current.comparisonTable.normalizedHeadcount || medianHeadcount(parsedProposals);

  const priorRounds = priorFeedback.length
    ? `\nEARLIER FEEDBACK ROUNDS (already reflected in the current comparison — do not undo them):\n${priorFeedback
        .map((f, i) => `${i + 1}. ${f}`)
        .join('\n')}\n`
    : '';

  const prompt = `You are revising an existing standardized comparison of HRIS/HR Tech vendor proposals for a client evaluation. The vendors are: ${vendorNames.join(', ')}. An advisor reviewed the completed comparison and wrote feedback. Apply the feedback and return the complete revised comparison.

HOW TO REVISE:
- The CURRENT COMPARISON below is the baseline. It already reflects the advisor's earlier clarifications and any edits they made by hand in the table. Treat it as correct except where the feedback says otherwise.
- Change only what the feedback asks for, plus anything that must change as a direct consequence (for example, a note or standardization note describing a value you changed). Copy every other row, cell value, note and citation exactly as it appears in the current comparison.
- Keep existing row "id" values. Give new rows new unique ids. Keep sections and rows in their current order unless the feedback asks to reorder them.
- Cells with "isManualOverride": true were set by hand. Leave them unchanged unless the feedback explicitly addresses them.
- If the feedback conflicts with the source proposals, follow the feedback (the advisor may have information from calls or emails) and record the adjustment in standardizationNotes.
- If part of the feedback is ambiguous or can't be applied, leave that part of the comparison unchanged and say so in changeSummary.
- Subtotal and Totals rows are recalculated by the system afterwards, but still include them.

${comparisonRules(targetHeadcount)}

PARSED PROPOSALS (source data):
${JSON.stringify(parsedProposals, null, 2)}
${advisorContext ? `\n${advisorContext}\n` : ''}${priorRounds}
CURRENT COMPARISON:
${JSON.stringify(
  {
    comparisonTable: stripAuditData(current.comparisonTable),
    standardizationNotes: current.standardizationNotes,
    vendorNotes: current.vendorNotes,
    nextSteps: current.nextSteps,
    citations: current.citations,
  },
  null,
  2
)}

ADVISOR FEEDBACK TO APPLY:
---
${feedback}
---

${comparisonSchema(vendorNames, targetHeadcount)}

In addition to the fields above, include a top-level "changeSummary" array of short plain-language strings, one per change you made (e.g. "Moved Paylocity's carrier feed fee from Service Fees to Implementation Fees"). List anything from the feedback you could not apply, with the reason.`;

  const result = await requestComparison<RevisionResult>(
    prompt,
    'Revising the comparison',
    'The revised comparison was too long for the AI to finish. Try splitting your ' +
      'feedback into smaller rounds.'
  );

  result.changeSummary = Array.isArray(result.changeSummary) ? result.changeSummary : [];
  validateAndFixComparison(result, parsedProposals, targetHeadcount);
  return result;
}

export async function generateClarifyingQuestions(
  parsedProposals: ParsedProposal[],
  projectType: ProjectType = 'comparison'
): Promise<ClarifyingQuestion[]> {
  const vendorNames = parsedProposals.map((p) => p.vendorName);
  const isStandalone = projectType === 'standalone';

  // A single-quote review has no cross-vendor discrepancies to ask about, and
  // the gaps that matter are the ones hiding in that one document's fine print.
  const intro = isStandalone
    ? `You are an expert HRIS/HR Tech advisor reviewing a SINGLE vendor quote from "${vendorNames[0]}" for a client who is not running a competitive process.

Before producing the review, identify what an experienced advisor should confirm — missing pricing, ambiguous terms, and anything the quote leaves unsaid that changes the real cost.`
    : `You are an expert HRIS/HR Tech proposal analyst reviewing ${parsedProposals.length} parsed vendor proposals from: ${vendorNames.join(', ')}.

Before generating a final comparison, you need to identify any areas of uncertainty, missing data, ambiguities, or assumptions that an experienced advisor should review.`;

  const focusAreas = isStandalone
    ? `1. **Missing Data**: Key pricing fields that are null or "To be confirmed" — ask if the advisor has this info from emails, calls, or other docs.
2. **Ambiguities**: Pricing that could be read more than one way (unclear if a fee is monthly vs annual, per-employee vs flat, one-time vs recurring).
3. **Discrepancies**: Figures inside this quote that don't reconcile — a total that doesn't match its line items, a discount with no stated basis, a module listed twice.
4. **Assumptions**: Things the review would otherwise have to assume (headcount, contract term, whether an unpriced module is included or simply absent).
5. **General**: Contract terms the quote hints at but doesn't spell out — renewal, uplift, minimums, termination — that the advisor may know from the vendor conversation.`
    : `1. **Missing Data**: Key pricing fields that are null or "To be confirmed" — ask if the advisor has this info from emails, calls, or other docs.
2. **Ambiguities**: Pricing that could be interpreted multiple ways (e.g., unclear if a fee is monthly vs annual, per-employee vs flat).
3. **Discrepancies**: Differences between vendors that seem unusual (e.g., one vendor includes a module free that others charge for — is it truly included or missing from their quote?).
4. **Assumptions**: Things the AI would need to assume for the comparison (e.g., headcount normalization, contract term alignment, how to handle price ranges).
5. **General**: Any other observations the advisor should verify before the comparison is finalized.`;

  const prompt = `${intro}

PARSED PROPOSAL${isStandalone ? '' : 'S'}:
${JSON.stringify(parsedProposals, null, 2)}

Analyze the ${isStandalone ? 'quote' : 'proposals'} and generate clarifying questions. Focus on:

${focusAreas}

RULES:
- Generate between 3-8 questions. Focus on the most impactful items.
- Be specific — reference exact vendor names, module names, and dollar amounts.
- Each question should be actionable — the advisor can either provide a concrete answer or confirm the AI's suggested default.
- Do NOT ask generic questions. Every question should be grounded in something specific from the parsed data.
- Sort by importance: missing data and discrepancies first, assumptions last.
- ${isStandalone ? 'There is only one vendor, so set "vendorName" to that vendor or null.' : 'Set "vendorName" to the vendor a question is about, or null when it applies to all.'}

Return ONLY valid JSON (no markdown, no explanation) as an array:
[
  {
    "id": "q1",
    "category": "missing_data|ambiguity|discrepancy|assumption|general",
    "vendorName": "<specific vendor name or null if applies to all>",
    "question": "<the question for the advisor>",
    "context": "<brief explanation of why this matters for the analysis>",
    "suggestedDefault": "<what the AI would assume if the advisor skips this, or null>"
  }
]`;

  const message = await createMessage({ maxTokens: 8000, prompt });

  const { data } = parseJsonResponse<ClarifyingQuestion[]>(message, 'Generating clarifying questions');
  // A truncated list is still usable here: every recovered question is complete,
  // and unanswered questions fall back to the AI's defaults anyway.
  return Array.isArray(data) ? data : [];
}
