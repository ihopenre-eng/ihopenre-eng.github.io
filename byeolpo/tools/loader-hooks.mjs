// Module resolution hooks used by register.mjs (do not import this file directly).
//
// 1. Mirrors the browser import map of index.html in Node:
//      three            → vendor/three/build/three.module.js
//      three/addons/*   → vendor/three/examples/jsm/*
//      rapier           → vendor/rapier/rapier.mjs
// 2. Lets a *directory* be the entry point: `node --import ./tools/register.mjs --test tests/`.
//    Node 22+ hands a bare directory argument to the child process unchanged (and then dies with
//    ERR_UNSUPPORTED_DIR_IMPORT), so the directory is replaced by a generated module that imports
//    every *.test.{mjs,js,cjs} below it.
//
// The hooks are synchronous and never await nextResolve(), so the same functions work with both
// module.registerHooks() (in-thread) and module.register() (loader thread).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Exact-match specifiers (same keys as the browser import map). */
export const IMPORT_MAP = {
  three: 'vendor/three/build/three.module.js',
  rapier: 'vendor/rapier/rapier.mjs',
};
/** Prefix specifiers (trailing slash, like import map path prefixes). */
export const IMPORT_MAP_PREFIXES = {
  'three/addons/': 'vendor/three/examples/jsm/',
};

const TEST_FILE = /\.test\.[cm]?js$/;
const SKIP_DIRS = new Set(['node_modules', '.git']);

/** @returns {string | null} file: URL for a mapped bare specifier */
export function mapSpecifier(specifier) {
  if (Object.hasOwn(IMPORT_MAP, specifier)) {
    return pathToFileURL(path.join(PROJECT_ROOT, IMPORT_MAP[specifier])).href;
  }
  for (const prefix of Object.keys(IMPORT_MAP_PREFIXES)) {
    if (specifier.startsWith(prefix)) {
      const rest = specifier.slice(prefix.length);
      return pathToFileURL(path.join(PROJECT_ROOT, IMPORT_MAP_PREFIXES[prefix], rest)).href;
    }
  }
  return null;
}

/** Recursively lists test files below dir, sorted so runs are reproducible. */
export function listTestFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && TEST_FILE.test(entry.name)) out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

function directoryEntry(specifier) {
  let dir;
  try {
    dir = specifier.startsWith('file:') ? fileURLToPath(specifier) : path.resolve(specifier);
    if (!fs.statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  const files = listTestFiles(dir).map((f) => [path.relative(dir, f), pathToFileURL(f).href]);
  // A file that fails to load (syntax error, bad import) must not hide the other files' tests:
  // it becomes one failing test instead.
  const source = `import { test } from 'node:test';
const files = ${JSON.stringify(files)};
if (files.length === 0) console.log('# no *.test.mjs files under ' + ${JSON.stringify(dir)});
for (const [rel, url] of files) {
  try { await import(url); }
  catch (err) { test('load ' + rel, () => { throw err; }); }
}
`;
  return `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`;
}

export function resolve(specifier, context, nextResolve) {
  const mapped = mapSpecifier(specifier);
  if (mapped) return { url: mapped, format: 'module', shortCircuit: true };
  if (context.parentURL === undefined) {
    const entry = directoryEntry(specifier);
    if (entry) return { url: entry, format: 'module', shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
