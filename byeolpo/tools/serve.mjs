#!/usr/bin/env node
// Static file server for the byeolpo/ directory.
//
//   node tools/serve.mjs [--port 8080] [--host 127.0.0.1] [--mount /prefix=/abs/dir]... [--verbose]
//
// Every other tool imports startServer() and listens on an ephemeral port (port 0), so parallel
// runs never collide. Responses are never cached: an edited file is always what the next reload sees.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PORT = 8080;
const DEFAULT_HOST = '127.0.0.1';

/** Extension → Content-Type. Anything not listed is served as application/octet-stream. */
export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ico': 'image/x-icon',
  '.ktx2': 'image/ktx2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const NO_CACHE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
};

export function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  // extension-less files in this repo are text (LICENSE, CNAME ...)
  if (!ext) return 'text/plain; charset=utf-8';
  return MIME[ext] || 'application/octet-stream';
}

// ---------------------------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------------------------

/**
 * @typedef {Object} ServeOptions
 * @property {string} [root]    directory served at "/" (default: the byeolpo/ project root)
 * @property {number} [port]    0 = ephemeral (default for tools)
 * @property {string} [host]
 * @property {Record<string,string>} [mounts]  extra URL prefixes → directories, e.g. {'/_tmp': '/tmp/x'}
 * @property {boolean} [listing] render a directory index when a directory has no index.html
 * @property {(entry: {method:string, url:string, status:number, ms:number}) => void} [onRequest]
 */

/**
 * Starts the static server.
 * @param {ServeOptions} [options]
 * @returns {Promise<{server: http.Server, port: number, host: string, url: string, root: string, close(): Promise<void>}>}
 */
export function startServer(options = {}) {
  const root = path.resolve(options.root || PROJECT_ROOT);
  const host = options.host || DEFAULT_HOST;
  const listing = options.listing !== false;
  const mounts = normalizeMounts(options.mounts);
  const sockets = new Set();

  const server = http.createServer((req, res) => {
    const t0 = performance.now();
    const done = (status) => {
      if (options.onRequest) {
        options.onRequest({ method: req.method || 'GET', url: req.url || '/', status, ms: performance.now() - t0 });
      }
    };
    handle(req, res, { root, mounts, listing }).then(done, (err) => {
      if (!res.headersSent) send(res, req, 500, 'text/plain; charset=utf-8', `500 ${err && err.message}`);
      else res.destroy();
      done(500);
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  // Tools hold the server only for the lifetime of one browser session; don't let keep-alive sockets
  // delay shutdown.
  server.keepAliveTimeout = 1000;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, host, () => {
      server.off('error', reject);
      const address = /** @type {import('node:net').AddressInfo} */ (server.address());
      const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
      resolve({
        server,
        port: address.port,
        host,
        root,
        url: `http://${shownHost}:${address.port}`,
        close: () =>
          new Promise((r) => {
            for (const s of sockets) s.destroy();
            server.close(() => r());
          }),
      });
    });
  });
}

function normalizeMounts(mounts) {
  const out = [];
  for (const [prefix, dir] of Object.entries(mounts || {})) {
    let p = prefix.startsWith('/') ? prefix : `/${prefix}`;
    p = p.replace(/\/+$/, '');
    if (!p) throw new Error('a mount prefix must not be "/" (use root instead)');
    out.push({ prefix: p, dir: path.resolve(dir) });
  }
  // longest prefix wins
  out.sort((a, b) => b.prefix.length - a.prefix.length);
  return out;
}

/** Maps a URL pathname to {base, file}; null when the path escapes its base directory. */
function resolvePath(pathname, root, mounts) {
  let base = root;
  let rel = pathname;
  for (const m of mounts) {
    if (pathname === m.prefix || pathname.startsWith(`${m.prefix}/`)) {
      base = m.dir;
      rel = pathname.slice(m.prefix.length) || '/';
      break;
    }
  }
  const file = path.normalize(path.join(base, rel));
  if (file !== base && !file.startsWith(base + path.sep)) return null;
  return { base, file };
}

async function handle(req, res, { root, mounts, listing }) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    send(res, req, 405, 'text/plain; charset=utf-8', '405 Method Not Allowed', { Allow: 'GET, HEAD' });
    return 405;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname);
  } catch {
    send(res, req, 400, 'text/plain; charset=utf-8', '400 Bad Request');
    return 400;
  }
  if (pathname.includes('\0')) {
    send(res, req, 400, 'text/plain; charset=utf-8', '400 Bad Request');
    return 400;
  }

  const resolved = resolvePath(pathname, root, mounts);
  if (!resolved) {
    send(res, req, 403, 'text/plain; charset=utf-8', '403 Forbidden');
    return 403;
  }
  let { file } = resolved;

  let stat = await fs.promises.stat(file).catch(() => null);
  if (stat && stat.isDirectory()) {
    if (!pathname.endsWith('/')) {
      // keep relative URLs inside the page working
      const search = (req.url || '').includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      res.writeHead(301, { Location: `${encodeURI(pathname)}/${search}`, ...NO_CACHE });
      res.end();
      return 301;
    }
    const index = path.join(file, 'index.html');
    const indexStat = await fs.promises.stat(index).catch(() => null);
    if (indexStat && indexStat.isFile()) {
      file = index;
      stat = indexStat;
    } else if (listing) {
      send(res, req, 200, 'text/html; charset=utf-8', await renderListing(file, pathname));
      return 200;
    } else {
      stat = null;
    }
  }
  if (!stat || !stat.isFile()) {
    send(res, req, 404, 'text/plain; charset=utf-8', `404 Not Found: ${pathname}`);
    return 404;
  }

  const headers = {
    'Content-Type': mimeFor(file),
    'Content-Length': stat.size,
    'Last-Modified': stat.mtime.toUTCString(),
    'Accept-Ranges': 'bytes',
    ...NO_CACHE,
  };

  // Single byte ranges only (enough for <audio>/<video> seeking).
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (range && (range[1] !== '' || range[2] !== '') && stat.size > 0) {
    let start = range[1] === '' ? Math.max(0, stat.size - Number(range[2])) : Number(range[1]);
    let end = range[1] === '' || range[2] === '' ? stat.size - 1 : Math.min(Number(range[2]), stat.size - 1);
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}`, ...NO_CACHE });
      res.end();
      return 416;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(206, headers);
    if (method === 'HEAD') res.end();
    else await pipe(fs.createReadStream(file, { start, end }), res);
    return 206;
  }

  res.writeHead(200, headers);
  if (method === 'HEAD') res.end();
  else await pipe(fs.createReadStream(file), res);
  return 200;
}

function pipe(stream, res) {
  return new Promise((resolve, reject) => {
    stream.on('error', reject);
    res.on('close', resolve);
    stream.pipe(res);
  });
}

function send(res, req, status, type, body, extra = {}) {
  const buf = Buffer.from(body);
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length, ...NO_CACHE, ...extra });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

async function renderListing(dir, pathname) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  const rows = entries
    .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
    .map((e) => {
      const name = e.name + (e.isDirectory() ? '/' : '');
      return `<li><a href="${esc(encodeURIComponent(e.name))}${e.isDirectory() ? '/' : ''}">${esc(name)}</a></li>`;
    });
  return `<!doctype html><meta charset="utf-8"><title>${esc(pathname)}</title>
<style>body{font:14px/1.6 ui-monospace,monospace;background:#0B1220;color:#F2F0EA;padding:24px}a{color:#19C3B1;text-decoration:none}a:hover{color:#FFB547}ul{list-style:none;padding:0}</style>
<h1>${esc(pathname)}</h1><ul>${pathname !== '/' ? '<li><a href="../">../</a></li>' : ''}${rows.join('')}</ul>`;
}

/** Parses repeated "--mount /prefix=/dir" values into the {prefix: dir} map startServer() takes. */
export function parseMounts(values) {
  const mounts = {};
  for (const v of values || []) {
    const i = v.indexOf('=');
    if (i <= 0) throw new Error(`--mount expects /prefix=/dir, got "${v}"`);
    mounts[v.slice(0, i)] = v.slice(i + 1);
  }
  return mounts;
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------
const HELP = `Usage: node tools/serve.mjs [options]

Serves the byeolpo/ directory (no caching) for manual checks in a real browser.

  --port N            port to listen on (default ${DEFAULT_PORT}; 0 = any free port)
  --host H            interface (default ${DEFAULT_HOST}; use 0.0.0.0 to test from a phone on the LAN)
  --root DIR          directory to serve (default: the project root)
  --mount /p=/dir     also serve /dir under the URL prefix /p (repeatable)
  --verbose           log every request (default: only 4xx/5xx)
  --help
`;

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        port: { type: 'string', short: 'p' },
        host: { type: 'string' },
        root: { type: 'string' },
        mount: { type: 'string', multiple: true },
        verbose: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    process.stderr.write(`invalid --port "${values.port}"\n`);
    process.exit(2);
  }

  let srv;
  try {
    srv = await startServer({
      root: values.root,
      host: values.host,
      port,
      mounts: parseMounts(values.mount),
      onRequest: ({ method, url, status, ms }) => {
        if (values.verbose || status >= 400) {
          process.stdout.write(`${status} ${method} ${url} ${ms.toFixed(0)}ms\n`);
        }
      },
    });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      process.stderr.write(`port ${port} is already in use - pick another with --port N (or --port 0 for any free port)\n`);
    } else {
      process.stderr.write(`${(err && err.message) || err}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(`byeolpo dev server\n  root  ${srv.root}\n  game  ${srv.url}/index.html\n  dev   ${srv.url}/dev/\n(Ctrl+C to stop)\n`);
  const stop = () => srv.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main();
}
