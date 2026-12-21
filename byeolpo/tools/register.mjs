// Node preload that makes the game's bare specifiers ('three', 'three/addons/*', 'rapier') resolve
// to vendor/, exactly like the import map in index.html. Usage (from the project root):
//
//   node --import ./tools/register.mjs --test tests/            # = npm test
//   node --import ./tools/register.mjs --test tests/foo.test.mjs
//   node --import ./tools/register.mjs some-script.mjs
//
// See loader-hooks.mjs for what is mapped and why a directory entry point works.

import * as nodeModule from 'node:module';
import { resolve } from './loader-hooks.mjs';

if (typeof nodeModule.registerHooks === 'function') {
  // Node >= 22.15: synchronous in-thread hooks (also apply to require()).
  nodeModule.registerHooks({ resolve });
} else if (typeof nodeModule.register === 'function') {
  // Node 20.6 - 22.14: hooks run on the loader thread.
  nodeModule.register('./loader-hooks.mjs', import.meta.url);
} else {
  throw new Error(`tools/register.mjs needs Node >= 20.6 (found ${process.version})`);
}
