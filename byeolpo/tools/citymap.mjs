#!/usr/bin/env node
// Top-down debug map of CityData (GAME_PROMPT §9.C "디버그 지도 렌더"):
//
//   node tools/citymap.mjs --out map.png [--size 1900x1500 | --size 1900] [--bbox x0,z0,x1,z1]
//                          [--layers terrain,roads,...] [--seed byeolpo] [--lang ko|en]
//
// Layers (default *):  terrain* tiles districts* cells blocks* lots buildings* roads* nodes lanes
//                      connectors signals* crosswalks* walk pois* props names* ids legend*
//   --layers all        every layer            --layers +lanes,+walk    defaults plus these
//   --layers -terrain   defaults minus these
// The map is north-up (+X right, +Z down). Road colours: highway orange, arterial yellow, street
// white, alley grey; elevated roads get a dark casing and a drop shadow.
// The picture is drawn on a canvas in headless Chromium (tools/lib/browser.mjs) and saved as PNG.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadPlaywright } from './lib/browser.mjs';
import { ensureParentDir, fmtBytes } from './lib/util.mjs';

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WIDTH = 1900;
const MAX_PIXELS = 8192;
const TERRAIN_RASTER_MAX = 760; // terrain is sampled on a coarser grid and scaled up
const ALL_LAYERS = ['terrain', 'tiles', 'districts', 'cells', 'blocks', 'lots', 'buildings', 'roads', 'nodes', 'lanes', 'connectors', 'signals', 'crosswalks', 'walk', 'pois', 'props', 'names', 'ids', 'legend'];
const DEFAULT_LAYERS = ['terrain', 'districts', 'blocks', 'buildings', 'roads', 'signals', 'crosswalks', 'pois', 'names', 'legend'];
const FONT_FILE = path.join(ROOT, 'assets', 'fonts', 'do-hyeon.woff2');

function parseLayers(text) {
  if (!text) return new Set(DEFAULT_LAYERS);
  if (text === 'all') return new Set(ALL_LAYERS);
  const items = text.split(',').map((s) => s.trim()).filter(Boolean);
  const relative = items.every((s) => s.startsWith('+') || s.startsWith('-'));
  const set = new Set(relative ? DEFAULT_LAYERS : []);
  for (const item of items) {
    const name = item.replace(/^[+-]/, '');
    if (!ALL_LAYERS.includes(name)) throw new Error(`unknown layer "${name}" (known: ${ALL_LAYERS.join(', ')})`);
    if (item.startsWith('-')) set.delete(name);
    else set.add(name);
  }
  return set;
}

const flat2 = (pts) => {
  const out = new Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) {
    out[i * 2] = +pts[i][0].toFixed(2);
    out[i * 2 + 1] = +pts[i][pts[i].length - 1].toFixed(2);
  }
  return out;
};
const flatXZ = (typed, stride = 3) => {
  const n = Math.floor(typed.length / stride);
  const out = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = +typed[i * stride].toFixed(2);
    out[i * 2 + 1] = +typed[i * stride + stride - 1].toFixed(2);
  }
  return out;
};

/** Terrain colours → RGBA raster (north-up) for the bbox. */
function terrainRaster(terrain, bbox, w, h) {
  const buf = Buffer.alloc(w * h * 4);
  const dx = (bbox.x1 - bbox.x0) / w;
  const dz = (bbox.z1 - bbox.z0) / h;
  const sea = terrain.seaLevel;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const LAND = [233, 229, 219], SAND = [222, 206, 160], SHALLOW = [86, 160, 178], DEEP = [28, 62, 96];
  const HILL0 = [170, 190, 150], HILL1 = [92, 128, 92], HILL2 = [70, 96, 78], ROCK = [150, 146, 136], PROM = [186, 186, 180];
  for (let j = 0; j < h; j++) {
    const z = bbox.z0 + (j + 0.5) * dz;
    for (let i = 0; i < w; i++) {
      const x = bbox.x0 + (i + 0.5) * dx;
      const y = terrain.height(x, z);
      let c;
      if (y < sea) {
        const depth = sea - y;
        c = mix(SHALLOW, DEEP, Math.min(1, depth / 9));
      } else if (y > 1.2) {
        const t = Math.min(1, y / 110);
        c = t < 0.25 ? mix(HILL0, HILL1, t / 0.25) : mix(HILL1, HILL2, (t - 0.25) / 0.75);
        // cheap hill shading from the slope towards the north-west
        const s = (terrain.height(x + 6, z + 6) - y) / 6;
        const shade = Math.max(-0.22, Math.min(0.22, -s * 0.6));
        c = [c[0] * (1 + shade), c[1] * (1 + shade), c[2] * (1 + shade)];
      } else if (y < 0.1) {
        const kind = terrain.surface(x, z);
        c = kind === 'sand' ? mix([196, 182, 140], SAND, Math.min(1, (y - sea) / 1.2)) : kind === 'paver' ? PROM : ROCK;
      } else c = LAND;
      const k = (j * w + i) * 4;
      buf[k] = c[0];
      buf[k + 1] = c[1];
      buf[k + 2] = c[2];
      buf[k + 3] = 255;
    }
  }
  return buf.toString('base64');
}

/** Everything the page needs, reduced to plain arrays. */
function buildPayload(data, terrain, bbox, size, layers, lang) {
  const P = { bbox, size, layers: [...layers], lang, seed: data.seed, tileSize: data.tileSize || 128 };
  const inBox = (x, z, pad = 60) => x >= bbox.x0 - pad && x <= bbox.x1 + pad && z >= bbox.z0 - pad && z <= bbox.z1 + pad;
  const anyIn = (pts, pad = 60) => {
    for (const p of pts) if (inBox(p[0], p[p.length - 1], pad)) return true;
    return false;
  };
  if (layers.has('terrain')) {
    const scale = Math.min(1, TERRAIN_RASTER_MAX / Math.max(size.width, size.height));
    const w = Math.max(8, Math.round(size.width * scale));
    const h = Math.max(8, Math.round(size.height * scale));
    P.terrain = { w, h, rgba: terrainRaster(terrain, bbox, w, h) };
  }
  P.districts = (data.districts || []).map((d) => ({ id: d.id, name: d.name[lang] || d.name.ko, poly: flat2(d.polygon), c: d.center }));
  P.cells = layers.has('cells') ? (data.cells || []).map((c) => ({ poly: flat2(c.polygon), style: c.style, use: c.use, id: c.id })) : [];
  P.blocks = (data.blocks || []).filter((b) => anyIn(b.polygon)).map((b) => ({ poly: flat2(b.polygon), d: b.district, use: b.use || null, id: b.id }));
  P.lots = layers.has('lots') ? (data.lots || []).filter((l) => anyIn(l.polygon)).map((l) => ({ poly: flat2(l.polygon), use: l.use })) : [];
  P.buildings = (data.buildings || []).filter((b) => anyIn(b.footprint)).map((b) => ({ poly: flat2(b.footprint), h: b.height, t: b.type }));
  const edges = (data.roads && data.roads.edges) || [];
  const nodes = (data.roads && data.roads.nodes) || [];
  P.edges = edges.filter((e) => anyIn(e.points, 200)).map((e) => ({
    id: e.id, c: e.class, w: e.width, sl: e.sidewalk.left, sr: e.sidewalk.right, el: !!e.elevated, st: e.structure || null,
    y: e.elevated ? Math.max(e.points[0][1], e.points[e.points.length - 1][1]) : 0, pts: flat2(e.points), name: e.name ? e.name[lang] || e.name.ko : '', len: e.len, pk: e.parking ? 1 : 0,
  }));
  P.nodes = nodes.filter((n) => inBox(n.x, n.z)).map((n) => ({
    id: n.id, x: n.x, z: n.z, k: n.kind, sig: n.signal !== undefined && n.signal !== null && n.signal >= 0 ? 1 : 0, deg: n.edges.length,
    poly: n.polygon ? flat2(n.polygon) : null, outer: n.outer ? flat2(n.outer) : null,
  }));
  P.lanes = layers.has('lanes') ? (data.lanes || []).filter((l) => inBox(l.pts[0], l.pts[2], 200)).map((l) => ({ pts: flatXZ(l.pts), d: l.dir, k: l.kind })) : [];
  P.connectors = layers.has('connectors') ? (data.connectors || []).filter((c) => inBox(c.pts[0], c.pts[2])).map((c) => ({ pts: flatXZ(c.pts), t: c.turn })) : [];
  P.crosswalks = (data.crosswalks || []).filter((c) => inBox(c.a[0], c.a[c.a.length - 1])).map((c) => ({ a: [c.a[0], c.a[c.a.length - 1]], b: [c.b[0], c.b[c.b.length - 1]], w: c.width, sig: c.signal ? 1 : 0 }));
  if (layers.has('walk') && data.walk && data.walk.nodes.length) {
    const wn = data.walk.nodes;
    P.walk = data.walk.edges.filter((e) => inBox(wn[e.a * 3], wn[e.a * 3 + 2])).map((e) => [+wn[e.a * 3].toFixed(1), +wn[e.a * 3 + 2].toFixed(1), +wn[e.b * 3].toFixed(1), +wn[e.b * 3 + 2].toFixed(1), e.kind]);
  } else P.walk = [];
  P.pois = (data.pois || []).filter((p) => inBox(p.x, p.z)).map((p) => ({ x: p.x, z: p.z, t: p.type, id: p.id, name: p.name ? p.name[lang] || p.name.ko : p.id }));
  P.props = [];
  if (layers.has('props')) {
    const push = (p) => inBox(p.x, p.z, 0) && P.props.push([+p.x.toFixed(1), +p.z.toFixed(1), p.type]);
    for (const group of data.props || []) {
      if (Array.isArray(group)) group.forEach(push);
      else if (group && Array.isArray(group.items)) group.items.forEach(push);
      else if (group && group.type) push(group);
    }
  }
  P.coast = data.water ? [flat2(data.water.coast), data.water.island ? flat2(data.water.island) : []] : [];
  P.spawn = data.spawn && data.spawn.player ? data.spawn.player : null;
  P.counts = {
    nodes: nodes.length, edges: edges.length, lanes: (data.lanes || []).length, connectors: (data.connectors || []).length,
    signals: (data.signals || []).length, blocks: (data.blocks || []).length, buildings: (data.buildings || []).length, pois: (data.pois || []).length,
  };
  return P;
}

/** Runs inside the page. */
/* eslint-disable no-undef */
function drawInPage(P) {
  const W = P.size.width, H = P.size.height;
  const canvas = document.getElementById('map');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const k = W / (P.bbox.x1 - P.bbox.x0);
  const X = (x) => (x - P.bbox.x0) * k;
  const Z = (z) => (z - P.bbox.z0) * k;
  const on = (name) => P.layers.includes(name);
  const FONT = '"Do Hyeon", "Noto Sans CJK KR", "Malgun Gothic", sans-serif';
  const path = (flat, close) => {
    g.beginPath();
    for (let i = 0; i < flat.length; i += 2) (i ? g.lineTo(X(flat[i]), Z(flat[i + 1])) : g.moveTo(X(flat[i]), Z(flat[i + 1])));
    if (close) g.closePath();
  };
  g.fillStyle = '#1c3e60';
  g.fillRect(0, 0, W, H);

  if (P.terrain) {
    const t = P.terrain;
    const bin = atob(t.rgba);
    const arr = new Uint8ClampedArray(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const tmp = document.createElement('canvas');
    tmp.width = t.w;
    tmp.height = t.h;
    tmp.getContext('2d').putImageData(new ImageData(arr, t.w, t.h), 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(tmp, 0, 0, W, H);
  } else {
    g.fillStyle = '#e9e5db';
    for (const c of P.coast) if (c.length) {
      path(c.concat([P.bbox.x1 + 500, c[c.length - 1], P.bbox.x1 + 500, P.bbox.z0 - 500, P.bbox.x0 - 500, P.bbox.z0 - 500, P.bbox.x0 - 500, c[1]]), true);
      g.fill();
    }
  }

  const DCOL = { jungang: '#3b6fd4', yetgol: '#c2573a', saebyeok: '#2f8f8f', eunmorae: '#d19a1f', gaon: '#5a9a3c', musoe: '#7a6a8e', daloreum: '#4c7a4c', byeolseom: '#c24f8e' };

  if (on('blocks')) {
    for (const b of P.blocks) {
      path(b.poly, true);
      const base = DCOL[b.d] || '#888888';
      g.fillStyle = b.use === 'water' ? 'rgba(0,0,0,0)' : b.use === 'park' || b.use === 'river' || b.use === 'buffer' ? 'rgba(120,170,110,0.45)' : base + '2e';
      g.fill();
      g.strokeStyle = 'rgba(60,60,60,0.25)';
      g.lineWidth = Math.max(0.5, 0.4 * k);
      g.stroke();
    }
  }
  if (on('cells')) {
    g.font = `${Math.max(10, 9 * Math.sqrt(k) * 2)}px ${FONT}`;
    for (const c of P.cells) {
      path(c.poly, true);
      g.strokeStyle = 'rgba(200,0,120,0.7)';
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.stroke();
      g.setLineDash([]);
      let sx = 0, sz = 0;
      for (let i = 0; i < c.poly.length; i += 2) {
        sx += c.poly[i];
        sz += c.poly[i + 1];
      }
      g.fillStyle = 'rgba(160,0,90,0.9)';
      g.fillText(`${c.id}:${c.style}${c.use ? '/' + c.use : ''}`, X(sx / (c.poly.length / 2)) - 20, Z(sz / (c.poly.length / 2)));
    }
  }
  if (on('lots')) {
    for (const l of P.lots) {
      path(l.poly, true);
      g.strokeStyle = 'rgba(90,70,40,0.5)';
      g.lineWidth = 0.6;
      g.stroke();
    }
  }
  if (on('tiles')) {
    g.strokeStyle = 'rgba(0,0,0,0.12)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = Math.ceil(P.bbox.x0 / P.tileSize) * P.tileSize; x <= P.bbox.x1; x += P.tileSize) {
      g.moveTo(X(x), 0);
      g.lineTo(X(x), H);
    }
    for (let z = Math.ceil(P.bbox.z0 / P.tileSize) * P.tileSize; z <= P.bbox.z1; z += P.tileSize) {
      g.moveTo(0, Z(z));
      g.lineTo(W, Z(z));
    }
    g.stroke();
  }

  // ---- roads -----------------------------------------------------------------------------------
  const RANK = { alley: 0, street: 1, arterial: 2, highway: 3 };
  const RCOL = { alley: '#c9c5bc', street: '#ffffff', arterial: '#f6cf5b', highway: '#ee8a45' };
  const edges = P.edges.slice().sort((a, b) => (a.el ? 10 : 0) + RANK[a.c] - ((b.el ? 10 : 0) + RANK[b.c]));
  if (on('roads')) {
    g.lineJoin = 'round';
    // right-of-way (sidewalk) casing
    g.lineCap = 'butt';
    for (const e of edges) {
      if (e.el) continue;
      path(e.pts);
      g.strokeStyle = e.sl + e.sr > 0 ? '#aaa69b' : '#8f8b82';
      g.lineWidth = Math.max(1.6, (e.w + e.sl + e.sr) * k + (e.sl + e.sr > 0 ? 0 : 1));
      g.stroke();
    }
    for (const n of P.nodes) {
      if (!n.outer) continue;
      path(n.outer, true);
      g.fillStyle = '#aaa69b';
      g.fill();
    }
    g.lineCap = 'round';
    for (const e of edges) {
      if (e.el) continue;
      path(e.pts);
      g.strokeStyle = RCOL[e.c];
      g.lineWidth = Math.max(1, e.w * k);
      g.stroke();
    }
    for (const n of P.nodes) {
      if (!n.poly) continue;
      path(n.poly, true);
      g.fillStyle = k > 1.2 ? '#ece6d6' : '#f3ead0';
      g.fill();
      if (k > 1.2) {
        g.strokeStyle = 'rgba(60,60,60,0.55)';
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
    // elevated on top, with a shadow
    for (const e of edges) {
      if (!e.el) continue;
      g.lineCap = 'butt';
      g.save();
      g.translate(3 + e.y * 0.12 * k, 3 + e.y * 0.12 * k);
      path(e.pts);
      g.strokeStyle = 'rgba(0,0,0,0.22)';
      g.lineWidth = Math.max(2, e.w * k);
      g.stroke();
      g.restore();
      path(e.pts);
      g.strokeStyle = '#4b3a2c';
      g.lineWidth = Math.max(3, e.w * k + 3);
      g.stroke();
      path(e.pts);
      g.strokeStyle = e.st === 'bridge' ? '#ff6b4a' : RCOL[e.c];
      g.lineWidth = Math.max(1.6, e.w * k);
      g.stroke();
    }
    // centre lines where there is room
    if (k >= 0.8) {
      for (const e of edges) {
        if (e.c === 'alley') continue;
        path(e.pts);
        g.strokeStyle = e.c === 'street' ? 'rgba(215,170,40,0.9)' : 'rgba(120,90,20,0.9)';
        g.lineWidth = Math.max(0.6, 0.25 * k);
        g.stroke();
      }
    }
  }
  if (on('crosswalks') && k >= 0.9) {
    for (const c of P.crosswalks) {
      const ax = X(c.a[0]), az = Z(c.a[1]), bx = X(c.b[0]), bz = Z(c.b[1]);
      g.beginPath();
      g.moveTo(ax, az);
      g.lineTo(bx, bz);
      g.strokeStyle = c.sig ? '#ffffff' : '#e8e8e8';
      g.lineWidth = Math.max(1.5, c.w * k);
      g.setLineDash([Math.max(1, 0.5 * k), Math.max(1, 0.5 * k)]);
      g.stroke();
      g.setLineDash([]);
    }
  }
  if (on('lanes')) {
    const arrow = (flat, col) => {
      path(flat);
      g.strokeStyle = col;
      g.lineWidth = Math.max(0.7, 0.3 * k);
      g.stroke();
      // arrow head at 60 % of the lane
      let total = 0;
      for (let i = 2; i < flat.length; i += 2) total += Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
      let acc = 0;
      for (let i = 2; i < flat.length; i += 2) {
        const L = Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
        if (acc + L >= total * 0.6 && L > 0) {
          const t = (total * 0.6 - acc) / L;
          const px = X(flat[i - 2] + (flat[i] - flat[i - 2]) * t), pz = Z(flat[i - 1] + (flat[i + 1] - flat[i - 1]) * t);
          const ang = Math.atan2(flat[i + 1] - flat[i - 1], flat[i] - flat[i - 2]);
          const s = Math.max(3, 1.3 * k);
          g.beginPath();
          g.moveTo(px + Math.cos(ang) * s, pz + Math.sin(ang) * s);
          g.lineTo(px + Math.cos(ang + 2.5) * s, pz + Math.sin(ang + 2.5) * s);
          g.lineTo(px + Math.cos(ang - 2.5) * s, pz + Math.sin(ang - 2.5) * s);
          g.closePath();
          g.fillStyle = col;
          g.fill();
          break;
        }
        acc += L;
      }
    };
    for (const l of P.lanes) arrow(l.pts, l.d > 0 ? '#1f5fd0' : '#d0402a');
  }
  if (on('connectors')) {
    const CC = { L: '#c026d3', S: '#15803d', R: '#0891b2', U: '#ea580c' };
    for (const c of P.connectors) {
      path(c.pts);
      g.strokeStyle = CC[c.t] || '#333';
      g.lineWidth = Math.max(0.6, 0.22 * k);
      g.stroke();
    }
  }
  if (on('walk')) {
    const WC = { sidewalk: '#15803d', crosswalk: '#ea580c', path: '#7c3aed', plaza: '#0d9488' };
    for (const e of P.walk) {
      g.beginPath();
      g.moveTo(X(e[0]), Z(e[1]));
      g.lineTo(X(e[2]), Z(e[3]));
      g.strokeStyle = WC[e[4]] || '#000';
      g.lineWidth = Math.max(0.7, 0.3 * k);
      g.stroke();
    }
    if (k >= 1.5) {
      g.fillStyle = '#14532d';
      for (const e of P.walk) {
        g.fillRect(X(e[0]) - 1, Z(e[1]) - 1, 2, 2);
        g.fillRect(X(e[2]) - 1, Z(e[3]) - 1, 2, 2);
      }
    }
  }
  if (on('buildings')) {
    for (const b of P.buildings) {
      path(b.poly, true);
      const v = Math.max(70, 190 - Math.min(120, b.h * 0.9));
      g.fillStyle = `rgb(${v},${v - 6},${v - 14})`;
      g.fill();
      g.strokeStyle = 'rgba(40,40,40,0.6)';
      g.lineWidth = 0.5;
      g.stroke();
    }
  }
  if (on('props')) {
    for (const p of P.props) {
      g.fillStyle = /tree|cherry/.test(p[2]) ? '#2f9e44' : /lamp|light/.test(p[2]) ? '#f59f00' : '#495057';
      g.fillRect(X(p[0]) - 1, Z(p[1]) - 1, 2, 2);
    }
  }
  if (on('nodes')) {
    for (const n of P.nodes) {
      g.beginPath();
      g.arc(X(n.x), Z(n.z), Math.max(1.5, 1.2 * k), 0, 6.3);
      g.fillStyle = n.k === 'junction' ? '#222' : n.k === 'bend' ? '#2563eb' : '#dc2626';
      g.fill();
    }
  }
  if (on('signals')) {
    for (const n of P.nodes) {
      if (!n.sig) continue;
      const r = Math.max(2.6, Math.min(7, 2.2 * k));
      g.beginPath();
      g.arc(X(n.x), Z(n.z), r, 0, 6.3);
      g.fillStyle = '#e03131';
      g.fill();
      g.lineWidth = Math.max(0.8, r * 0.3);
      g.strokeStyle = '#fff';
      g.stroke();
    }
  }
  if (on('districts')) {
    g.setLineDash([10, 6]);
    g.lineWidth = 2;
    for (const d of P.districts) {
      path(d.poly, true);
      g.strokeStyle = (DCOL[d.id] || '#444') + 'cc';
      g.stroke();
    }
    g.setLineDash([]);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const fs = Math.max(13, Math.min(46, 70 * k));
    g.font = `${fs}px ${FONT}`;
    for (const d of P.districts) {
      const x = X(d.c[0]), z = Z(d.c[1]);
      if (x < -50 || z < -50 || x > W + 50 || z > H + 50) continue;
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.strokeText(d.name, x, z);
      g.fillStyle = DCOL[d.id] || '#444';
      g.fillText(d.name, x, z);
    }
  }
  if (on('names')) {
    const fs = Math.max(9, Math.min(15, 9 + 3 * k));
    g.font = `${fs}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const placed = [];
    const want = edges.filter((e) => e.name && (RANK[e.c] >= 2 ? e.len > 180 : k > 1.3 && e.len > 60)).sort((a, b) => RANK[b.c] - RANK[a.c] || b.len - a.len);
    for (const e of want) {
      // midpoint and direction
      let total = 0;
      for (let i = 2; i < e.pts.length; i += 2) total += Math.hypot(e.pts[i] - e.pts[i - 2], e.pts[i + 1] - e.pts[i - 1]);
      let acc = 0, mx = e.pts[0], mz = e.pts[1], ang = 0;
      for (let i = 2; i < e.pts.length; i += 2) {
        const L = Math.hypot(e.pts[i] - e.pts[i - 2], e.pts[i + 1] - e.pts[i - 1]);
        if (acc + L >= total / 2) {
          const t = (total / 2 - acc) / (L || 1);
          mx = e.pts[i - 2] + (e.pts[i] - e.pts[i - 2]) * t;
          mz = e.pts[i - 1] + (e.pts[i + 1] - e.pts[i - 1]) * t;
          ang = Math.atan2(e.pts[i + 1] - e.pts[i - 1], e.pts[i] - e.pts[i - 2]);
          break;
        }
        acc += L;
      }
      const px = X(mx), pz = Z(mz);
      if (px < 0 || pz < 0 || px > W || pz > H) continue;
      const minGap = RANK[e.c] >= 2 ? 260 : 120;
      if (placed.some((p) => (p.name === e.name && Math.hypot(p.x - px, p.z - pz) < minGap) || Math.hypot(p.x - px, p.z - pz) < 26)) continue;
      placed.push({ name: e.name, x: px, z: pz });
      if (ang > Math.PI / 2) ang -= Math.PI;
      if (ang < -Math.PI / 2) ang += Math.PI;
      g.save();
      g.translate(px, pz);
      g.rotate(ang);
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.strokeText(e.name, 0, 0);
      g.fillStyle = e.el ? '#7a1f0a' : '#33312c';
      g.fillText(e.name, 0, 0);
      g.restore();
    }
  }
  if (on('pois')) {
    const PC = { safehouse: '#19c3b1', garage: '#ffb547', gunshop: '#ff5a4f', hospital: '#e03131', police_station: '#1c7ed6', gas: '#f08c00', store: '#2f9e44', giver: '#ae3ec9', story: '#862e9c', landmark: '#0b1220' };
    g.font = `${Math.max(9, Math.min(13, 8 + 2 * k))}px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const p of P.pois) {
      const minor = ['collectible', 'photo_spot', 'bus_stop', 'stunt', 'taxi_stand'].includes(p.t);
      g.beginPath();
      g.arc(X(p.x), Z(p.z), minor ? 2 : 4, 0, 6.3);
      g.fillStyle = PC[p.t] || '#555';
      g.fill();
      g.strokeStyle = '#fff';
      g.lineWidth = 1;
      g.stroke();
      if (!minor && k > 0.8) {
        g.fillStyle = '#111';
        g.fillText(p.name, X(p.x) + 6, Z(p.z));
      }
    }
  }
  if (on('ids') && k >= 1.2) {
    g.font = `${Math.max(9, 3 * k)}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#b00020';
    for (const n of P.nodes) g.fillText(String(n.id), X(n.x), Z(n.z));
    g.fillStyle = '#0b3d91';
    for (const e of edges) {
      const m = Math.floor(e.pts.length / 4) * 2;
      g.fillText(`e${e.id}`, X((e.pts[m] + e.pts[Math.max(0, m - 2)]) / 2), Z((e.pts[m + 1] + e.pts[Math.max(1, m - 1)]) / 2));
    }
  }
  if (P.spawn) {
    g.beginPath();
    g.arc(X(P.spawn.x), Z(P.spawn.z), 6, 0, 6.3);
    g.fillStyle = '#19c3b1';
    g.fill();
    g.strokeStyle = '#0b1220';
    g.lineWidth = 2;
    g.stroke();
  }
  if (on('legend')) {
    const pad = 10;
    const lines = [
      `별포 BYEOLPO · seed ${P.seed}`,
      `nodes ${P.counts.nodes} · edges ${P.counts.edges} · lanes ${P.counts.lanes} · connectors ${P.counts.connectors}`,
      `signals ${P.counts.signals} · blocks ${P.counts.blocks} · buildings ${P.counts.buildings} · pois ${P.counts.pois}`,
      `x ${Math.round(P.bbox.x0)}..${Math.round(P.bbox.x1)}  z ${Math.round(P.bbox.z0)}..${Math.round(P.bbox.z1)}  (${k.toFixed(2)} px/m)`,
    ];
    g.font = `14px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    const bw = Math.max(...lines.map((s) => g.measureText(s).width)) + pad * 2;
    g.fillStyle = 'rgba(11,18,32,0.82)';
    g.fillRect(8, 8, bw, lines.length * 18 + pad * 2 + 46);
    g.fillStyle = '#f2f0ea';
    lines.forEach((s, i) => g.fillText(s, 8 + pad, 8 + pad + i * 18));
    // road class key
    let kx = 8 + pad;
    const ky = 8 + pad + lines.length * 18 + 6;
    for (const [name, col] of [['highway', RCOL.highway], ['arterial', RCOL.arterial], ['street', RCOL.street], ['alley', RCOL.alley]]) {
      g.fillStyle = col;
      g.fillRect(kx, ky + 3, 18, 8);
      g.fillStyle = '#f2f0ea';
      g.fillText(name, kx + 22, ky);
      kx += 30 + g.measureText(name).width;
    }
    // scale bar
    const nice = [10, 20, 50, 100, 200, 500, 1000].find((m) => m * k >= 70) || 1000;
    const sy = ky + 24;
    g.fillStyle = '#f2f0ea';
    g.fillRect(8 + pad, sy + 6, nice * k, 3);
    g.fillText(`${nice} m`, 8 + pad + nice * k + 6, sy);
    // north arrow
    g.beginPath();
    g.moveTo(W - 30, 14);
    g.lineTo(W - 20, 44);
    g.lineTo(W - 30, 36);
    g.lineTo(W - 40, 44);
    g.closePath();
    g.fillStyle = 'rgba(11,18,32,0.85)';
    g.fill();
    g.fillStyle = '#0b1220';
    g.font = `13px ${FONT}`;
    g.textAlign = 'center';
    g.fillText('N', W - 30, 46);
  }
  return canvas.toDataURL('image/png').split(',')[1];
}
/* eslint-enable no-undef */

/**
 * Renders CityData to a PNG file.
 * @param {object} data CityData
 * @param {{out: string, width?: number, height?: number, bbox?: number[], layers?: Set<string>, lang?: string}} opts
 */
export async function renderCityMap(data, opts) {
  const { createTerrain } = await import(pathToFileURL(path.join(ROOT, 'src/city/gen/terrain.js')).href);
  const b = data.bounds;
  const bbox = opts.bbox ? { x0: opts.bbox[0], z0: opts.bbox[1], x1: opts.bbox[2], z1: opts.bbox[3] } : { x0: b.minX, z0: b.minZ, x1: b.maxX, z1: b.maxZ };
  if (!(bbox.x1 > bbox.x0 && bbox.z1 > bbox.z0)) throw new Error('--bbox must be x0,z0,x1,z1 with x0 < x1 and z0 < z1');
  const aspect = (bbox.z1 - bbox.z0) / (bbox.x1 - bbox.x0);
  let width = opts.width || DEFAULT_WIDTH;
  let height = Math.round(width * aspect);
  if (opts.height && opts.width) {
    // fit the bbox inside the requested frame, keeping metres square
    const k = Math.min(opts.width / (bbox.x1 - bbox.x0), opts.height / (bbox.z1 - bbox.z0));
    width = Math.round((bbox.x1 - bbox.x0) * k);
    height = Math.round((bbox.z1 - bbox.z0) * k);
  }
  if (width > MAX_PIXELS || height > MAX_PIXELS) throw new Error(`map of ${width}x${height} px is too large (max ${MAX_PIXELS})`);
  const layers = opts.layers || new Set(DEFAULT_LAYERS);
  const terrain = createTerrain(data.terrain);
  const payload = buildPayload(data, terrain, bbox, { width, height }, layers, opts.lang || 'ko');

  const fontB64 = fs.existsSync(FONT_FILE) ? fs.readFileSync(FONT_FILE).toString('base64') : null;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
${fontB64 ? `@font-face{font-family:"Do Hyeon";src:url(data:font/woff2;base64,${fontB64}) format("woff2");}` : ''}
html,body{margin:0;background:#0b1220}canvas{display:block}</style></head>
<body><canvas id="map"></canvas><span style="font-family:'Do Hyeon'">별포</span></body></html>`;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    const b64 = await page.evaluate(drawInPage, payload);
    ensureParentDir(opts.out);
    fs.writeFileSync(opts.out, Buffer.from(b64, 'base64'));
  } finally {
    await browser.close();
  }
  return { out: opts.out, width, height, bbox, layers: [...layers], counts: payload.counts };
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      size: { type: 'string' },
      bbox: { type: 'string' },
      layers: { type: 'string' },
      seed: { type: 'string' },
      lang: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !values.out) {
    process.stdout.write(
      'Usage: node tools/citymap.mjs --out map.png [--size 1900x1500|1900] [--bbox x0,z0,x1,z1] [--layers a,b|all|+a,-b] [--seed s] [--lang ko|en]\n' +
        `Layers: ${ALL_LAYERS.join(' ')}\nDefault: ${DEFAULT_LAYERS.join(' ')}\n`,
    );
    process.exit(values.help ? 0 : 1);
  }
  let width, height;
  if (values.size) {
    const m = /^(\d+)(?:\s*[x×,]\s*(\d+))?$/.exec(values.size.trim());
    if (!m) throw new Error(`--size expects WIDTH or WIDTHxHEIGHT, got "${values.size}"`);
    width = Number(m[1]);
    height = m[2] ? Number(m[2]) : undefined;
  }
  const bbox = values.bbox ? values.bbox.split(',').map(Number) : undefined;
  if (bbox && (bbox.length !== 4 || bbox.some((n) => !Number.isFinite(n)))) throw new Error('--bbox expects x0,z0,x1,z1');
  const layers = parseLayers(values.layers);

  // Prefer the full generator (stage 2 included) when the system entry exports one.
  const t0 = performance.now();
  let data = null;
  const candidates = ['src/city/citydata.js', 'src/city/generate.js'];
  for (const rel of candidates) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const mod = await import(pathToFileURL(file).href);
    const fn = mod.generateCityData || mod.generateCity;
    if (typeof fn !== 'function') continue;
    data = fn(values.seed || undefined);
    break;
  }
  if (!data) throw new Error('no CityData generator found (src/city/generate.js)');
  const genMs = performance.now() - t0;
  const res = await renderCityMap(data, { out: path.resolve(values.out), width, height, bbox, layers, lang: values.lang || 'ko' });
  process.stdout.write(`${JSON.stringify({ ok: true, ...res, generateMs: Math.round(genMs), bytes: fmtBytes(fs.statSync(res.out).size) })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`citymap.mjs: ${err.stack || err}\n`);
    process.exit(1);
  });
}
