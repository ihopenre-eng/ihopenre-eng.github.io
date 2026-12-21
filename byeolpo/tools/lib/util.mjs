// Small helpers shared by the tools. No dependencies.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "960x540" → {width, height}; throws on anything else. */
export function parseSize(text) {
  const m = /^(\d+)\s*[x×*,]\s*(\d+)$/i.exec(String(text).trim());
  if (!m) throw new Error(`expected a size like 960x540, got "${text}"`);
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (width < 16 || height < 16 || width > 8192 || height > 8192) throw new Error(`size out of range: ${text}`);
  return { width, height };
}

/** "0,60,120" → [0, 60, 120] */
export function parseNumberList(text) {
  const out = String(text)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number);
  if (out.length === 0 || out.some((n) => !Number.isFinite(n))) throw new Error(`expected a comma-separated number list, got "${text}"`);
  return out;
}

export function parseNumber(text, name, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new Error(`invalid ${name}: "${text}"`);
  }
  return n;
}

export function truncate(text, max = 600) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}… (+${s.length - max} chars)` : s;
}

/** Caps a list for the result JSON; the true length stays visible via "<key>Count". */
export function capList(list, max = 20) {
  return list.length > max ? list.slice(0, max) : list;
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function fmtMs(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function ensureParentDir(file) {
  ensureDir(path.dirname(path.resolve(file)));
  return file;
}

/** Plain-text table. rows: string[][]; first row is the header. align: 'l' | 'r' per column. */
export function table(rows, align = []) {
  const widths = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] || 0, displayWidth(String(cell)))));
  const line = (row) =>
    row
      .map((cell, i) => {
        const s = String(cell);
        const pad = ' '.repeat(Math.max(0, widths[i] - displayWidth(s)));
        return align[i] === 'r' ? pad + s : s + pad;
      })
      .join('  ')
      .trimEnd();
  const out = [line(rows[0]), widths.map((w) => '-'.repeat(w)).join('  ')];
  for (const row of rows.slice(1)) out.push(line(row));
  return out.join('\n');
}

/** Hangul and other wide glyphs take two terminal cells. */
function displayWidth(s) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    w += (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60) ? 2 : 1;
  }
  return w;
}

/**
 * Runs a command, capturing output. Never throws for a non-zero exit code.
 * @returns {Promise<{code: number|null, signal: string|null, stdout: string, stderr: string, error?: Error}>}
 */
export function run(cmd, args, { cwd, timeoutMs = 120000, input } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ code: null, signal: null, stdout: '', stderr: '', error });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, ...r });
    };
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (error) => finish({ code: null, signal: null, error }));
    child.on('close', (code, signal) => finish({ code, signal }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** Prints the single-line result JSON that every tool ends its stdout with. */
export function printResult(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
