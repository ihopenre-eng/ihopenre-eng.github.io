#!/usr/bin/env node
// Contact sheet: several screenshots → one labelled PNG (ImageMagick `montage`).
//
//   node tools/sheet.mjs --out sheet.png a.png b.png c.png
//   node tools/sheet.mjs --out sheet.png --cols 3 --cell 480x270 --title "가람 LOD0" --labels "정면,측면,후면" a.png b.png c.png
//
// Also used as a library: shot.mjs --sheet calls makeSheet().

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ensureParentDir, parseNumber, parseSize, printResult, run } from './lib/util.mjs';

// ---------------------------------------------------------------------------------------------
// Tuning (palette = GAME_PROMPT §3.1)
// ---------------------------------------------------------------------------------------------
const BG = '#0B1220';
const FG = '#F2F0EA';
const TITLE_FG = '#19C3B1';
const MAX_CELL_WIDTH = 480;
/** Keeps a default sheet small enough to read comfortably in one look. */
const MAX_SHEET_WIDTH = 1920;
const GAP = 6;
const POINT_SIZE = 15;
const TITLE_POINT_SIZE = 22;
/** Label fonts in order of preference; must contain Hangul. Matched against `fc-list :lang=ko`. */
const FONT_PREFERENCE = [/Gothic A1.*Bold/i, /Gothic A1/i, /Noto Sans (CJK )?KR/i, /Nanum ?Gothic/i, /Malgun/i, /Apple SD Gothic/i, /Do ?Hyeon/i];

let cachedFont;
/** @returns {Promise<string|null>} path of a font file that can draw Korean labels */
export async function findLabelFont() {
  if (cachedFont !== undefined) return cachedFont;
  cachedFont = null;
  const r = await run('fc-list', [':lang=ko', 'file', 'family', 'style']);
  if (r.code === 0) {
    const fonts = r.stdout
      .split('\n')
      .map((line) => {
        const i = line.indexOf(':');
        return i > 0 ? { file: line.slice(0, i).trim(), desc: line.slice(i + 1) } : null;
      })
      .filter((f) => f && fs.existsSync(f.file));
    for (const pattern of FONT_PREFERENCE) {
      const hit = fonts.find((f) => pattern.test(f.desc) || pattern.test(f.file));
      if (hit) {
        cachedFont = hit.file;
        return cachedFont;
      }
    }
    if (fonts.length) cachedFont = fonts[0].file;
  }
  return cachedFont;
}

/** montage expands %x escapes and reads "@file" - neutralise both in user text. */
function safeText(text) {
  return String(text).replace(/%/g, '%%').replace(/^@/, '\\@');
}

export function defaultCols(n) {
  if (n <= 3) return n;
  if (n === 4) return 2;
  if (n <= 6) return 3;
  if (n <= 8) return 4;
  if (n === 9) return 3;
  if (n <= 12) return 4;
  return Math.ceil(Math.sqrt(n));
}

async function imageSize(file) {
  const r = await run('identify', ['-format', '%w %h', `${file}[0]`]);
  if (r.error || r.code !== 0) throw new Error(`cannot read image ${file}: ${(r.error && r.error.message) || r.stderr.trim()}`);
  const [w, h] = r.stdout.trim().split(/\s+/).map(Number);
  return { width: w, height: h };
}

/**
 * @param {Object} o
 * @param {string} o.out                 output PNG
 * @param {string[]} o.images
 * @param {(string|null)[]} [o.labels]   default: file names without extension; null/'' = no label
 * @param {boolean} [o.noLabels]
 * @param {number} [o.cols]
 * @param {{width:number,height:number}} [o.cell]  tile size; default derives from the first image
 * @param {string} [o.title]
 * @param {number} [o.gap]
 * @param {string} [o.bg]
 * @param {string} [o.fg]
 * @param {string} [o.font]
 * @param {number} [o.pointSize]
 * @returns {Promise<{out:string, images:number, cols:number, rows:number, cell:{width:number,height:number}, width:number, height:number, bytes:number}>}
 */
export async function makeSheet(o) {
  const images = (o.images || []).map((f) => path.resolve(f));
  if (images.length === 0) throw new Error('makeSheet: no input images');
  for (const f of images) if (!fs.existsSync(f)) throw new Error(`makeSheet: missing image ${f}`);
  const out = path.resolve(o.out);

  const cols = Math.max(1, Math.min(o.cols || defaultCols(images.length), images.length));
  const rows = Math.ceil(images.length / cols);
  let cell = o.cell;
  if (!cell) {
    const first = await imageSize(images[0]);
    const width = Math.min(first.width, MAX_CELL_WIDTH, Math.floor(MAX_SHEET_WIDTH / cols));
    cell = { width, height: Math.max(1, Math.round((width * first.height) / first.width)) };
  }
  const gap = o.gap ?? GAP;
  const font = o.font || (await findLabelFont());

  const args = ['-background', o.bg || BG, '-fill', o.fg || FG];
  if (font) args.push('-font', font);
  args.push('-pointsize', String(o.pointSize || POINT_SIZE));
  images.forEach((file, i) => {
    let label = o.noLabels ? '' : o.labels && o.labels[i] !== undefined ? o.labels[i] : path.basename(file).replace(/\.[^.]+$/, '');
    label = label == null ? '' : String(label);
    // an empty -label still has to be passed, otherwise the previous one sticks
    args.push('-label', safeText(label), file);
  });
  args.push('-tile', `${cols}x${rows}`, '-geometry', `${cell.width}x${cell.height}+${gap}+${gap}`);
  if (o.title) {
    // -title is drawn with -fill/-pointsize as set *at the end* of the command line
    args.push('-fill', TITLE_FG, '-pointsize', String(TITLE_POINT_SIZE), '-title', safeText(o.title));
  }
  ensureParentDir(out);
  args.push(`png:${out}`);

  const r = await run('montage', args, { timeoutMs: 180000 });
  if (r.error) {
    throw new Error(`could not run ImageMagick "montage" (${r.error.message}). Install ImageMagick 6/7 (apt-get install imagemagick).`);
  }
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`montage failed (exit ${r.code}): ${r.stderr.trim().slice(0, 800)}`);
  const size = await imageSize(out);
  return { out, images: images.length, cols, rows, cell, width: size.width, height: size.height, bytes: fs.statSync(out).size };
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------
const HELP = `Usage: node tools/sheet.mjs --out sheet.png [options] a.png b.png ...

Combines images into one labelled contact sheet.

  --out FILE          output PNG (required)
  --cols N            tiles per row (default: chosen from the image count)
  --cell WxH          tile size in px (default: first image scaled to <= ${MAX_CELL_WIDTH} px wide)
  --labels "a,b,c"    comma-separated labels in input order (default: file names)
  --label TEXT        one label per use, in input order (for labels containing commas)
  --no-labels         no text under the tiles
  --title TEXT        heading above the sheet
  --gap N             px between tiles (default ${GAP})
  --bg COLOR --fg COLOR   colours (default ${BG} / ${FG})
  --font FILE         label font (default: a Korean-capable system font via fc-list)
  --pointsize N       label size (default ${POINT_SIZE})
  --help

Prints one JSON line: {ok, out, images, cols, rows, cell, width, height, bytes}.
`;

async function main() {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' },
        cols: { type: 'string' },
        cell: { type: 'string' },
        labels: { type: 'string' },
        label: { type: 'string', multiple: true },
        'no-labels': { type: 'boolean' },
        title: { type: 'string' },
        gap: { type: 'string' },
        bg: { type: 'string' },
        fg: { type: 'string' },
        font: { type: 'string' },
        pointsize: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }));
    if (values.help) {
      process.stdout.write(HELP);
      return;
    }
    if (!values.out) throw new Error('--out is required');
    if (positionals.length === 0) throw new Error('no input images');
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${HELP}`);
    process.exit(2);
  }

  try {
    const labels = values.label || (values.labels !== undefined ? values.labels.split(',').map((s) => s.trim()) : undefined);
    const result = await makeSheet({
      out: values.out,
      images: positionals,
      labels,
      noLabels: values['no-labels'],
      cols: values.cols !== undefined ? parseNumber(values.cols, '--cols', { min: 1, integer: true }) : undefined,
      cell: values.cell ? parseSize(values.cell) : undefined,
      title: values.title,
      gap: values.gap !== undefined ? parseNumber(values.gap, '--gap', { min: 0, integer: true }) : undefined,
      bg: values.bg,
      fg: values.fg,
      font: values.font,
      pointSize: values.pointsize !== undefined ? parseNumber(values.pointsize, '--pointsize', { min: 4 }) : undefined,
    });
    process.stderr.write(`sheet ${result.out} (${result.cols}x${result.rows} tiles, ${result.width}x${result.height})\n`);
    printResult({ ok: true, ...result });
  } catch (err) {
    process.stderr.write(`sheet.mjs: ${err.message}\n`);
    printResult({ ok: false, error: err.message });
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main();
}
