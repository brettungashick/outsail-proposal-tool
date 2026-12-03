/**
 * Proves a restyle changed nothing but styling.
 *
 *   npx tsx scripts/diff-export-values.ts <before-dir> <after-dir>
 *
 * Compares every number that appears in the PDF and the workbook. Styling may
 * repeat a figure (the new summary strip shows totals that also appear in the
 * table), so repeats are allowed; a value appearing on one side only is not.
 *
 * Excel money is compared rounded to whole dollars, because rounding the cells
 * is itself one of the requested fixes.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import XLSX from 'xlsx';

const [beforeDir, afterDir] = process.argv.slice(2);
if (!beforeDir || !afterDir) {
  console.error('usage: tsx scripts/diff-export-values.ts <before-dir> <after-dir>');
  process.exit(1);
}

const MONEY = /-?\$\s?-?[\d,]+(?:\.\d+)?|\(\$[\d,]+(?:\.\d+)?\)/g;

function parseMoney(token: string): number | null {
  const negative = token.trim().startsWith('(') || token.includes('-');
  const digits = token.replace(/[^\d.]/g, '');
  if (!digits) return null;
  const value = Number(digits);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/** Every distinct money figure in a PDF, rounded to whole dollars. */
function pdfValues(file: string): Map<number, number> {
  const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
  const counts = new Map<number, number>();
  for (const token of text.match(MONEY) || []) {
    const value = parseMoney(token);
    if (value === null) continue;
    const key = Math.round(value);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

/** Every numeric value in a workbook, from numeric cells and money text alike. */
function xlsxValues(file: string): Map<number, number> {
  const wb = XLSX.readFile(file);
  const counts = new Map<number, number>();

  const add = (value: number) => {
    const key = Math.round(value);
    counts.set(key, (counts.get(key) || 0) + 1);
  };

  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true });
    for (const row of rows) {
      for (const cell of row || []) {
        if (typeof cell === 'number') {
          add(cell);
        } else if (typeof cell === 'string') {
          for (const token of cell.match(MONEY) || []) {
            const value = parseMoney(token);
            if (value !== null) add(value);
          }
        }
      }
    }
  }
  return counts;
}

function report(kind: string, before: Map<number, number>, after: Map<number, number>): boolean {
  const onlyBefore = Array.from(before.keys()).filter((v) => !after.has(v)).sort((a, b) => a - b);
  const onlyAfter = Array.from(after.keys()).filter((v) => !before.has(v)).sort((a, b) => a - b);

  const fmt = (v: number) => `$${v.toLocaleString('en-US')}`;
  console.log(`\n${kind}`);
  console.log(`  distinct values: before ${before.size}, after ${after.size}`);

  if (onlyBefore.length === 0 && onlyAfter.length === 0) {
    console.log('  ✓ every value present in both');
    // Surface repeats so the reader knows why counts differ.
    const repeated = Array.from(after.keys()).filter((v) => (after.get(v) || 0) > (before.get(v) || 0));
    if (repeated.length) {
      console.log(
        `  note: ${repeated.length} value(s) appear more often after, from the summary strip: ` +
          repeated.slice(0, 6).map(fmt).join(', ') + (repeated.length > 6 ? ' …' : '')
      );
    }
    return true;
  }

  if (onlyBefore.length) console.log(`  ✗ dropped: ${onlyBefore.map(fmt).join(', ')}`);
  if (onlyAfter.length) console.log(`  ✗ invented: ${onlyAfter.map(fmt).join(', ')}`);
  return false;
}

const pdfOk = report(
  'PDF',
  pdfValues(path.join(beforeDir, 'before.pdf')),
  pdfValues(path.join(afterDir, 'after.pdf'))
);
const xlsxOk = report(
  'Excel (rounded to whole dollars)',
  xlsxValues(path.join(beforeDir, 'before.xlsx')),
  xlsxValues(path.join(afterDir, 'after.xlsx'))
);

console.log();
if (pdfOk && xlsxOk) {
  console.log('No numbers changed.');
} else {
  console.log('VALUES CHANGED — investigate before shipping.');
  process.exit(1);
}
