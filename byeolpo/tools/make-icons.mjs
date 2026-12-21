#!/usr/bin/env node
// Generates the PWA / home-screen icons from code (no image assets are authored by hand):
//   node tools/make-icons.mjs [--out assets/icons] [--sizes 180,192,512] [--svg file.svg]
//
// Design: navy night sky, one teal star above an amber horizon line, the star's light broken into
// short strokes on the water below. Everything important stays inside the central 80 % circle, so
// the same files work as "maskable" icons.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadPlaywright } from './lib/browser.mjs';
import { ensureDir, fmtBytes, parseNumberList } from './lib/util.mjs';

// ---------------------------------------------------------------------------------------------
// Tuning (palette = GAME_PROMPT §3.1; geometry in a 512-unit box)
// ---------------------------------------------------------------------------------------------
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'assets', 'icons');
const DEFAULT_SIZES = [180, 192, 512];
const NAVY = '#0B1220';
const NAVY_HIGH = '#14213D'; // sky just above the horizon
const SEA = '#080E19';
const TEAL = '#19C3B1';
const AMBER = '#FFB547';
const STAR = { cx: 256, cy: 204, outer: 116, inner: 50, points: 5, round: 12 };
const HORIZON = { y: 344, x0: 112, x1: 400, thickness: 11 };
/** Reflection strokes under the horizon: [y, half width, opacity]. */
const REFLECTION = [
  [372, 54, 0.6],
  [393, 36, 0.38],
  [412, 20, 0.2],
];

function starPath({ cx, cy, outer, inner, points }) {
  const out = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    out.push(`${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`);
  }
  return `M${out.join('L')}Z`;
}

export function iconSvg(size = 512) {
  const h = HORIZON;
  const reflection = REFLECTION.map(
    ([y, half, opacity]) =>
      `<rect x="${STAR.cx - half}" y="${y - 4}" width="${half * 2}" height="8" rx="4" fill="${TEAL}" opacity="${opacity}"/>`,
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${NAVY}"/>
      <stop offset="1" stop-color="${NAVY_HIGH}"/>
    </linearGradient>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${SEA}"/>
      <stop offset="1" stop-color="${NAVY}"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${TEAL}" stop-opacity="0.34"/>
      <stop offset="0.55" stop-color="${TEAL}" stop-opacity="0.08"/>
      <stop offset="1" stop-color="${TEAL}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="${h.y}" fill="url(#sky)"/>
  <rect y="${h.y}" width="512" height="${512 - h.y}" fill="url(#sea)"/>
  <circle cx="${STAR.cx}" cy="${STAR.cy}" r="190" fill="url(#glow)"/>
  <path d="${starPath(STAR)}" fill="${TEAL}" stroke="${TEAL}" stroke-width="${STAR.round}" stroke-linejoin="round"/>
  ${reflection}
  <rect x="${h.x0}" y="${h.y - h.thickness / 2}" width="${h.x1 - h.x0}" height="${h.thickness}" rx="${h.thickness / 2}" fill="${AMBER}"/>
</svg>`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      sizes: { type: 'string' },
      svg: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write('Usage: node tools/make-icons.mjs [--out assets/icons] [--sizes 180,192,512] [--svg out.svg]\n');
    return;
  }
  const outDir = ensureDir(path.resolve(values.out || DEFAULT_OUT));
  const sizes = values.sizes ? parseNumberList(values.sizes) : DEFAULT_SIZES;
  if (values.svg) fs.writeFileSync(path.resolve(values.svg), iconSvg(512));

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const size of sizes) {
      const context = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      await page.setContent(`<!doctype html><html><body style="margin:0;background:${NAVY}">${iconSvg(size)}</body></html>`);
      const file = path.join(outDir, `app-${size}.png`);
      await page.screenshot({ path: file, type: 'png', clip: { x: 0, y: 0, width: size, height: size } });
      await context.close();
      process.stdout.write(`${file}  ${size}x${size}  ${fmtBytes(fs.statSync(file).size)}\n`);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${fs.realpathSync(process.argv[1])}`).href) {
  main().catch((err) => {
    process.stderr.write(`make-icons.mjs: ${err.stack || err}\n`);
    process.exit(1);
  });
}
