/**
 * Generates the binary assets the PDF export embeds, as base64 TypeScript
 * modules.
 *
 * jsPDF needs font and image bytes in hand at render time. Reading them off
 * disk inside a serverless function is fragile — the files are not part of the
 * traced bundle — so they are committed as source instead. Re-run this script
 * when the logo or the font selection changes:
 *
 *   node scripts/build-export-assets.mjs
 *
 * Requires: chromium (pre-installed) and python3 with fontTools, used only here
 * at authoring time. Neither is needed to build or run the app.
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Playwright is installed globally in this environment rather than as a project
// dependency. ESM import does not honour NODE_PATH, but CJS resolution does.
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'src', 'lib', 'export-assets');
const LOGO_SVG = path.join(ROOT, 'src', 'assets', 'outsail-logo.svg');

/** Python that actually has fontTools installed (see README note). */
const PYTHON = ['/usr/bin/python3', 'python3.13', 'python3'].find((p) => {
  try {
    execFileSync(p, ['-c', 'import fontTools'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});

// Every character the exports can emit. Subsetting to this keeps three font
// weights at roughly 60 KB instead of 600 KB. Includes the symbols the tables
// use: en/em dashes, the delta for vs-incumbent rows, multiplication sign,
// arrows, curly quotes and the mid-dot in the footer.
const CHARSET = [
  ...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), // ASCII
  ' ', '©', '®', '°', '·', '×', '÷',
  '–', '—', '‘', '’', '“', '”', '•',
  '…', '‰', '→', '↳', 'Δ', '≈', '≤',
  '≥', '€', '£',
].join('');

const FONT_WEIGHTS = [
  { weight: 400, name: 'Inter-Regular', style: 'normal' },
  { weight: 600, name: 'Inter-SemiBold', style: 'normal' },
  { weight: 700, name: 'Inter-Bold', style: 'normal' },
];

function log(...args) {
  console.log('[assets]', ...args);
}

/** Pull the Inter woff2 files out of the npm package into a temp dir. */
function fetchInterSources(tmp) {
  log('fetching @fontsource/inter…');
  execFileSync('npm', ['pack', '@fontsource/inter@5.3.0', '--silent'], {
    cwd: tmp,
    stdio: 'ignore',
  });
  const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
  execFileSync('tar', ['-xzf', tgz], { cwd: tmp });
  return path.join(tmp, 'package', 'files');
}

/**
 * woff2 -> subsetted ttf. Inter ships per-script subsets, so the Greek file
 * supplies the delta the latin one lacks; they are merged before subsetting.
 */
function buildFont(filesDir, tmp, { weight, name }) {
  const latin = path.join(filesDir, `inter-latin-${weight}-normal.woff2`);
  const greek = path.join(filesDir, `inter-greek-${weight}-normal.woff2`);
  const out = path.join(tmp, `${name}.ttf`);

  const script = `
import sys
from fontTools.ttLib import TTFont
from fontTools.merge import Merger
from fontTools.subset import Subsetter, Options

latin, greek, out, chars = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]

# Decompress both subsets to plain TTF first; the merger will not read woff2.
paths = []
for i, src in enumerate((latin, greek)):
    f = TTFont(src)
    f.flavor = None
    p = out + f'.part{i}.ttf'
    f.save(p)
    paths.append(p)

try:
    merged = Merger().merge(paths)
except Exception:
    # A merge failure only costs us the Greek glyphs; latin alone still works.
    merged = TTFont(paths[0])

# Freeze tabular figures. jsPDF draws glyphs straight from the cmap and never
# applies OpenType features, so 'tnum' would be inert at render time. Pointing
# the digit codepoints at the tabular variants bakes it in, which is what keeps
# money columns aligned down the page.
gsub = merged.get('GSUB')
if gsub is not None:
    tnum = {}
    for rec in gsub.table.FeatureList.FeatureRecord:
        if rec.FeatureTag == 'tnum':
            for idx in rec.Feature.LookupListIndex:
                for sub in gsub.table.LookupList.Lookup[idx].SubTable:
                    if hasattr(sub, 'mapping'):
                        tnum.update(sub.mapping)
    # Digits only. The feature also covers hyphen and parentheses, but a
    # digit-width hyphen looks broken inside prose ("per-module"), and the
    # digits alone are what keep a money column aligned.
    digits = set(range(0x30, 0x3A))
    if tnum:
        for table in merged['cmap'].tables:
            for cp, name in list(table.cmap.items()):
                if cp in digits and name in tnum:
                    table.cmap[cp] = tnum[name]

options = Options()
options.layout_features = ['kern', 'liga', 'tnum']
options.notdef_outline = True
options.recalc_bounds = True
options.drop_tables += ['DSIG']
sub = Subsetter(options=options)
sub.populate(text=chars)
sub.subset(merged)
merged.flavor = None
merged.save(out)
print('ok')
`;
  execFileSync(PYTHON, ['-c', script, latin, greek, out, CHARSET], { stdio: 'pipe' });
  return fs.readFileSync(out);
}

/**
 * Which of the requested characters the font actually ended up with. Inter has
 * no arrows, so asking for them silently yields nothing — the sanitizer needs
 * to know that rather than assume.
 */
function supportedCodepoints(ttfPath) {
  const script = `
import sys
from fontTools.ttLib import TTFont
f = TTFont(sys.argv[1])
cps = set()
for t in f['cmap'].tables:
    cps |= set(t.cmap.keys())
print(','.join(str(c) for c in sorted(cps)))
`;
  const out = execFileSync(PYTHON, ['-c', script, ttfPath], { encoding: 'utf8' });
  return out.trim().split(',').map(Number).filter((n) => Number.isFinite(n));
}

/**
 * Rasterize the logo, cropped to its ink rather than its square canvas, so the
 * PDF can place it against a known width without guessing at padding.
 */
async function buildLogo() {
  log('rasterizing logo…');
  const svg = fs.readFileSync(LOGO_SVG, 'utf8');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg}</body></html>`
    );

    // Union of the drawn paths, which is tighter than the 1000x1000 viewBox.
    const box = await page.evaluate(() => {
      const svgEl = document.querySelector('svg');
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const el of svgEl.querySelectorAll('path, circle, rect, polygon')) {
        const b = el.getBBox();
        x0 = Math.min(x0, b.x);
        y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.width);
        y1 = Math.max(y1, b.y + b.height);
      }
      return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    });

    // 1600px wide is far more than the ~38mm the PDF draws it at, so it stays
    // crisp when a reader zooms in.
    const targetWidth = 1600;
    const scale = targetWidth / box.width;
    const targetHeight = Math.round(box.height * scale);

    const cropped = svg.replace(
      /viewBox="[^"]*"/,
      `viewBox="${box.x} ${box.y} ${box.width} ${box.height}" width="${targetWidth}" height="${targetHeight}"`
    );
    await page.setViewportSize({ width: targetWidth, height: targetHeight });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${cropped}</body></html>`
    );
    const png = await page.locator('svg').screenshot({ omitBackground: true });
    log(`logo ${targetWidth}x${targetHeight}, ${(png.length / 1024).toFixed(1)} KB`);
    return { png, width: targetWidth, height: targetHeight };
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!PYTHON) {
    console.error('[assets] No python3 with fontTools found. pip install fonttools brotli');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outsail-assets-'));

  try {
    const filesDir = fetchInterSources(tmp);
    let codepoints = [];
    const fonts = FONT_WEIGHTS.map((spec) => {
      const ttf = buildFont(filesDir, tmp, spec);
      log(`${spec.name}: ${(ttf.length / 1024).toFixed(1)} KB`);
      if (codepoints.length === 0) {
        codepoints = supportedCodepoints(path.join(tmp, `${spec.name}.ttf`));
        const asked = new Set(Array.from(CHARSET).map((c) => c.codePointAt(0)));
        const missing = [...asked].filter((c) => !codepoints.includes(c));
        if (missing.length) {
          log(
            'not in Inter, will be substituted at render time:',
            missing.map((c) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`).join(' ')
          );
        }
      }
      return { ...spec, base64: ttf.toString('base64') };
    });

    const header =
      '// GENERATED by scripts/build-export-assets.mjs — do not edit by hand.\n' +
      '// Inter (SIL Open Font License 1.1), subset to the characters the exports use.\n\n';

    fs.writeFileSync(
      path.join(OUT_DIR, 'inter.ts'),
      header +
        'export interface EmbeddedFont {\n' +
        '  /** Filename registered in the jsPDF virtual filesystem. */\n' +
        '  file: string;\n' +
        '  /** Font family name used by setFont(). */\n' +
        '  family: string;\n' +
        "  style: 'normal';\n" +
        '  weight: number;\n' +
        '  base64: string;\n' +
        '}\n\n' +
        'export const INTER_FONTS: EmbeddedFont[] = [\n' +
        fonts
          .map(
            (f) =>
              `  {\n    file: '${f.name}.ttf',\n    family: 'Inter',\n    style: 'normal',\n` +
              `    weight: ${f.weight},\n    base64: '${f.base64}',\n  },`
          )
          .join('\n') +
        '\n];\n\n' +
        '/** Codepoints the embedded subset can actually render. */\n' +
        `export const INTER_CODEPOINTS: ReadonlySet<number> = new Set([${codepoints.join(',')}]);\n`
    );

    const logo = await buildLogo();
    fs.writeFileSync(
      path.join(OUT_DIR, 'logo.ts'),
      '// GENERATED by scripts/build-export-assets.mjs — do not edit by hand.\n' +
        '// Rasterized from src/assets/outsail-logo.svg, cropped to the artwork.\n\n' +
        `export const OUTSAIL_LOGO_PNG_BASE64 = '${logo.png.toString('base64')}';\n` +
        `export const OUTSAIL_LOGO_WIDTH = ${logo.width};\n` +
        `export const OUTSAIL_LOGO_HEIGHT = ${logo.height};\n` +
        `export const OUTSAIL_LOGO_ASPECT = ${(logo.width / logo.height).toFixed(6)};\n`
    );

    log('wrote', path.relative(ROOT, OUT_DIR));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[assets] failed:', err);
  process.exit(1);
});
