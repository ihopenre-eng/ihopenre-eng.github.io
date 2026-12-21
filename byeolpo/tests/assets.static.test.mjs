// Guards the hand-off files of WP-S2: PWA manifest + icons and the bundled fonts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel));
const FONT_BUDGET_BYTES = 600 * 1024; // GAME_PROMPT §4.2

/** Width/height from the IHDR chunk. */
function pngSize(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not a PNG');
  assert.equal(buf.subarray(12, 16).toString('latin1'), 'IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('manifest.webmanifest: landscape fullscreen PWA with existing, correctly sized icons', () => {
  const manifest = JSON.parse(read('manifest.webmanifest').toString('utf8'));
  assert.equal(manifest.display, 'fullscreen');
  assert.equal(manifest.orientation, 'landscape');
  assert.match(manifest.name, /별포/);
  assert.match(manifest.background_color, /^#[0-9A-F]{6}$/i);
  const sizes = new Set();
  for (const icon of manifest.icons) {
    const { width, height } = pngSize(read(icon.src));
    assert.equal(`${width}x${height}`, icon.sizes, `${icon.src} is ${width}x${height}`);
    assert.equal(icon.type, 'image/png');
    sizes.add(icon.sizes);
  }
  assert.ok(sizes.has('192x192') && sizes.has('512x512'), 'need 192 and 512 px icons');
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'), 'need a maskable icon');
});

test('bundled fonts: css/fonts.css points at existing woff2 files within the size budget', () => {
  const css = read('css/fonts.css').toString('utf8');
  const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 2, 'expected two @font-face sources');
  let total = 0;
  for (const url of urls) {
    const file = path.join(ROOT, 'css', url);
    assert.ok(fs.existsSync(file), `missing font file ${url}`);
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', `${url} is not WOFF2`);
    total += buf.length;
  }
  assert.ok(total <= FONT_BUDGET_BYTES, `fonts weigh ${total} bytes (budget ${FONT_BUDGET_BYTES})`);
  for (const family of ['Black Han Sans', 'Do Hyeon']) {
    assert.ok(css.includes(`font-family: "${family}"`), `@font-face for ${family}`);
  }
});

test('bundled fonts ship with their licence texts', () => {
  for (const name of ['OFL-BlackHanSans.txt', 'OFL-DoHyeon.txt']) {
    const text = read(`assets/fonts/${name}`).toString('utf8');
    assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/);
    assert.match(text, /^Copyright /m);
  }
});
