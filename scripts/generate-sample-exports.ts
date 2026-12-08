/**
 * Renders the UCP Seguin fixture through both exporters.
 *
 *   npx tsx scripts/generate-sample-exports.ts <out-dir> [label]
 *
 * Run it once before restyling and once after, then compare the two with
 * scripts/diff-export-values.ts to prove no figure moved.
 */
import fs from 'node:fs';
import path from 'node:path';
import { generatePdfBuffer } from '@/lib/export-pdf';
import { generateExcelBuffer } from '@/lib/export-excel';
import {
  UCP_SEGUIN_CITATIONS,
  UCP_SEGUIN_CLIENT_NAME,
  UCP_SEGUIN_NEXT_STEPS,
  UCP_SEGUIN_PROJECT_NAME,
  UCP_SEGUIN_REVIEW,
  UCP_SEGUIN_STANDARDIZATION_NOTES,
  UCP_SEGUIN_TABLE,
  UCP_SEGUIN_VENDOR_NOTES,
} from './fixtures/ucp-seguin';
import {
  COMPARISON_CITATIONS,
  COMPARISON_CLIENT_NAME,
  COMPARISON_NEXT_STEPS,
  COMPARISON_PROJECT_NAME,
  COMPARISON_STANDARDIZATION_NOTES,
  COMPARISON_TABLE,
  COMPARISON_VENDOR_COLORS,
  COMPARISON_VENDOR_NOTES,
} from './fixtures/comparison';
import {
  INCUMBENT_CLIENT_NAME,
  INCUMBENT_NEXT_STEPS,
  INCUMBENT_PROJECT_NAME,
  INCUMBENT_STANDARDIZATION_NOTES,
  INCUMBENT_TABLE,
  INCUMBENT_VENDOR_COLORS,
  INCUMBENT_VENDOR_NOTES,
} from './fixtures/vs-incumbent';

const outDir = process.argv[2];
const label = process.argv[3] || 'export';
if (!outDir) {
  console.error('usage: tsx scripts/generate-sample-exports.ts <out-dir> [label]');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

// Pinned so the generated date never makes two runs differ.
const FIXED_DATE = new Date('2026-12-03T12:00:00Z');
const RealDate = Date;
class StubDate extends RealDate {
  constructor(...args: ConstructorParameters<typeof Date>) {
    // @ts-expect-error - deliberately mirroring the Date constructor
    super(...(args.length ? args : [FIXED_DATE]));
  }
  static now() {
    return FIXED_DATE.getTime();
  }
}
globalThis.Date = StubDate as unknown as DateConstructor;

const args = [
  UCP_SEGUIN_TABLE,
  UCP_SEGUIN_STANDARDIZATION_NOTES,
  UCP_SEGUIN_VENDOR_NOTES,
  UCP_SEGUIN_NEXT_STEPS,
  UCP_SEGUIN_CITATIONS,
  UCP_SEGUIN_PROJECT_NAME,
  UCP_SEGUIN_REVIEW,
  UCP_SEGUIN_CLIENT_NAME,
] as const;

/** A real three-vendor comparison, which the single-quote fixture cannot test. */
const comparisonArgs = [
  COMPARISON_TABLE,
  COMPARISON_STANDARDIZATION_NOTES,
  COMPARISON_VENDOR_NOTES,
  COMPARISON_NEXT_STEPS,
  COMPARISON_CITATIONS,
  COMPARISON_PROJECT_NAME,
  null,
  COMPARISON_CLIENT_NAME,
  COMPARISON_VENDOR_COLORS,
] as const;

/** Today's spend against a proposal, where the delta rows are the document. */
const incumbentArgs = [
  INCUMBENT_TABLE,
  INCUMBENT_STANDARDIZATION_NOTES,
  INCUMBENT_VENDOR_NOTES,
  INCUMBENT_NEXT_STEPS,
  [],
  INCUMBENT_PROJECT_NAME,
  null,
  INCUMBENT_CLIENT_NAME,
  INCUMBENT_VENDOR_COLORS,
] as const;

async function main() {
  // The exporters' arity grew with the restyle (clientName); spreading keeps
  // this script working against both the old and new signatures.
  const pdf = (generatePdfBuffer as (...a: unknown[]) => Buffer)(...args);
  fs.writeFileSync(path.join(outDir, `${label}.pdf`), pdf);
  console.log(`${label}.pdf  ${(pdf.length / 1024).toFixed(1)} KB`);

  const comparisonPdf = (generatePdfBuffer as (...a: unknown[]) => Buffer)(...comparisonArgs);
  fs.writeFileSync(path.join(outDir, `${label}-comparison.pdf`), comparisonPdf);
  console.log(`${label}-comparison.pdf  ${(comparisonPdf.length / 1024).toFixed(1)} KB`);

  const incumbentPdf = (generatePdfBuffer as (...a: unknown[]) => Buffer)(...incumbentArgs);
  fs.writeFileSync(path.join(outDir, `${label}-incumbent.pdf`), incumbentPdf);
  console.log(`${label}-incumbent.pdf  ${(incumbentPdf.length / 1024).toFixed(1)} KB`);

  const xlsxResult = (generateExcelBuffer as (...a: unknown[]) => Buffer | Promise<Buffer>)(...args);
  const xlsx = await Promise.resolve(xlsxResult);
  fs.writeFileSync(path.join(outDir, `${label}.xlsx`), xlsx);
  console.log(`${label}.xlsx ${(xlsx.length / 1024).toFixed(1)} KB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
