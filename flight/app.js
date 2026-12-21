import { inverse, direct, arcPoints, subsolar } from './geo.js';
import { createTracker } from './tracker.js';

const RAD = Math.PI / 180;
const EARTH_KM = 6371;
const STORE = 'flight.v1';
const $ = (id) => document.getElementById(id);

let airports = [];      // { iata, name, city, cc, lat, lon, ko }
let land = [];          // 해안선 고리들: [lon, lat, lon, lat, ...]
let flight = null;      // { o, d }
let tracker = null;
let follow = false;     // true면 비행기 주변을 확대해서 본다
let clock = () => Date.now();
let source = null;      // 위치 수신을 멈추는 함수
let ticker = 0;
let geoError = '';
let lastSave = 0;
let isDemo = false;

// ───────── 지도 ─────────
const canvas = $('map');
const ctx = canvas.getContext('2d');
const base = document.createElement('canvas'); // 땅, 바다, 밤 그늘처럼 자주 안 바뀌는 층
const bctx = base.getContext('2d');
let W = 0, H = 0, DPR = 1;
let cam = null;         // { lat0, lon0, R, cx, cy, key }
let baseKey = '';

function projector(c) {
  const s0 = Math.sin(c.lat0 * RAD), c0 = Math.cos(c.lat0 * RAD);
  // 지구 뒤편의 점은 가장자리 원 위로 붙인다. 채우기 도형이 가장자리에서 자연스럽게 닫힌다.
  return (lat, lon) => {
    const p = lat * RAD, dl = (lon - c.lon0) * RAD, cp = Math.cos(p);
    const x = cp * Math.sin(dl), y = c0 * Math.sin(p) - s0 * cp * Math.cos(dl);
    const z = s0 * Math.sin(p) + c0 * cp * Math.cos(dl);
    if (z < 0) { const m = Math.hypot(x, y) || 1; return [c.cx + (c.R * x) / m, c.cy - (c.R * y) / m, false]; }
    return [c.cx + c.R * x, c.cy - c.R * y, true];
  };
}

function mapArea() {
  const sheet = document.querySelector('main:not([hidden]).sheet, main:not([hidden]) .sheet');
  const top = sheet ? sheet.getBoundingClientRect().top : H;
  return { w: W, h: Math.max(160, top) }; // 경로가 아래 패널에 가리지 않도록 그 위쪽만 쓴다
}

function camera(v) {
  const area = mapArea();
  const cx = area.w / 2, cy = area.h / 2;
  if (!flight) {
    const R = Math.max(W, H) * 0.62;
    return { lat0: 30, lon0: 150, R, cx, cy: area.h * 0.5, key: `idle:${W}:${H}:${area.h | 0}` };
  }
  const { o, d } = flight;
  if (follow && v && v.lat !== null) {
    const R = Math.min(area.w, area.h) / 2 / Math.sin(900 / EARTH_KM);
    // 지도 층을 매 틱 다시 그리지 않도록 중심을 2px 단위 격자에 맞춘다.
    const step = (2 / R) / RAD;
    const lat0 = Math.round(v.lat / step) * step, lon0 = Math.round(v.lon / step) * step;
    return { lat0, lon0, R, cx, cy, key: `f:${lat0.toFixed(4)}:${lon0.toFixed(4)}:${W}:${H}:${area.h | 0}` };
  }
  const mid = arcPoints(o.lat, o.lon, d.lat, d.lon, 2)[1];
  const unit = projector({ lat0: mid[0], lon0: mid[1], R: 1, cx: 0, cy: 0 });
  const a = unit(o.lat, o.lon);
  const mx = Math.max(Math.abs(a[0]), 0.004), my = Math.max(Math.abs(a[1]), 0.004);
  const R = Math.min((area.w / 2 - 40) / mx, (area.h / 2 - 56) / my, 26000);
  return { lat0: mid[0], lon0: mid[1], R, cx, cy, key: `r:${o.iata}:${d.iata}:${W}:${H}:${area.h | 0}` };
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 3);
  W = window.innerWidth; H = window.innerHeight;
  for (const c of [canvas, base]) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
  baseKey = '';
  draw();
}

function drawBase(c) {
  const g = bctx, P = projector(c);
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.fillStyle = '#060a13';
  g.fillRect(0, 0, W, H);

  // 대기권 빛과 바다
  const halo = g.createRadialGradient(c.cx, c.cy, c.R * 0.985, c.cx, c.cy, c.R * 1.06);
  halo.addColorStop(0, 'rgba(96,150,220,.32)');
  halo.addColorStop(1, 'rgba(96,150,220,0)');
  g.fillStyle = halo;
  g.beginPath(); g.arc(c.cx, c.cy, c.R * 1.06, 0, 7); g.fill();
  const sea = g.createRadialGradient(c.cx - c.R * 0.25, c.cy - c.R * 0.3, c.R * 0.1, c.cx, c.cy, c.R);
  sea.addColorStop(0, '#16304f');
  sea.addColorStop(1, '#0d1d33');
  g.fillStyle = sea;
  g.beginPath(); g.arc(c.cx, c.cy, c.R, 0, 7); g.fill();

  g.save();
  g.beginPath(); g.arc(c.cx, c.cy, c.R, 0, 7); g.clip();

  // 위선과 경선
  g.strokeStyle = 'rgba(150,185,230,.07)';
  g.lineWidth = 1;
  const line = (pts) => {
    g.beginPath();
    let pen = false;
    for (const [la, lo] of pts) {
      const q = P(la, lo);
      if (!q[2]) { pen = false; continue; }
      if (pen) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]);
      pen = true;
    }
    g.stroke();
  };
  for (let lo = -180; lo < 180; lo += 30) { const pts = []; for (let la = -84; la <= 84; la += 3) pts.push([la, lo]); line(pts); }
  for (let la = -60; la <= 60; la += 30) { const pts = []; for (let lo = -180; lo <= 180; lo += 3) pts.push([la, lo]); line(pts); }

  // 땅
  g.fillStyle = '#2b4160';
  g.strokeStyle = '#41608a';
  g.lineWidth = 0.8;
  g.lineJoin = 'round';
  g.beginPath();
  for (const ring of land) {
    let any = false, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    const pts = new Array(ring.length);
    for (let i = 0; i < ring.length; i += 2) {
      const q = P(ring[i + 1], ring[i]);
      pts[i] = q[0]; pts[i + 1] = q[1];
      if (q[2]) any = true;
      if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1]; if (q[1] > maxY) maxY = q[1];
    }
    if (!any || maxX < 0 || minX > W || maxY < 0 || minY > H) continue;
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
  }
  g.fill();
  g.stroke();

  // 밤. 낮과 밤의 경계는 태양에서 90도 떨어진 대원이다.
  const sun = subsolar(clock());
  const sl = sun.lat * RAD;
  g.beginPath();
  for (let b = 0; b < 360; b += 2) {
    const th = b * RAD;
    const la = Math.asin(Math.cos(sl) * Math.cos(th));
    const lo = sun.lon + Math.atan2(Math.sin(th) * Math.cos(sl), -Math.sin(sl) * Math.sin(la)) / RAD;
    const q = P(la / RAD, lo);
    if (b) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]);
  }
  g.closePath();
  // 위 도형은 항상 화면 중심 쪽 절반을 덮는다. 중심이 낮이면 반대쪽을 칠한다.
  const centerLit = Math.sin(c.lat0 * RAD) * Math.sin(sl) + Math.cos(c.lat0 * RAD) * Math.cos(sl) * Math.cos((c.lon0 - sun.lon) * RAD) > 0;
  g.fillStyle = 'rgba(3,6,16,.5)';
  if (centerLit) { g.rect(c.cx - c.R - 2, c.cy - c.R - 2, 2 * c.R + 4, 2 * c.R + 4); g.fill('evenodd'); }
  else g.fill();
  g.restore();

  // 출발지와 도착지를 잇는 최단 경로(참고선)
  if (flight) {
    const { o, d } = flight;
    g.strokeStyle = 'rgba(237,241,247,.16)';
    g.lineWidth = 1;
    line(arcPoints(o.lat, o.lon, d.lat, d.lon, 96));
  }
}

const PLANE = new Path2D('M0-13c1.3 0 2 1.6 2 3.4V-3l10 6.2v2.6L2 2.6v6.2l3.2 2.4V13L0 11.6-3.2 13v-1.8L-2 8.8V2.6l-10 3.2V3.2L-2-3v-6.6C-2-11.4-1.3-13 0-13z');

function draw(v) {
  if (!W) return;
  v = v || (tracker ? tracker.view(clock()) : null);
  cam = camera(v);
  const key = cam.key + ':' + Math.floor(clock() / 300000) + ':' + land.length;
  if (key !== baseKey) { drawBase(cam); baseKey = key; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(base, 0, 0);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (!flight) return;

  const P = projector(cam);
  const { o, d } = flight;
  const path = (pts, style, width, dash) => {
    ctx.beginPath();
    let pen = false;
    for (const [la, lo] of pts) {
      const q = P(la, lo);
      if (!q[2]) { pen = false; continue; }
      if (pen) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]);
      pen = true;
    }
    ctx.strokeStyle = style; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.setLineDash(dash || []);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  const has = v && v.lat !== null;
  if (has) {
    // 남은 길: 지금 위치에서 도착지까지
    path(arcPoints(v.lat, v.lon, d.lat, d.lon, 64), 'rgba(237,241,247,.55)', 1.5, [2, 6]);
    // 지나온 길
    const st = tracker.state;
    const flown = [];
    const first = st.track[0];
    if (first && inverse(o.lat, o.lon, first[0], first[1]).dist > 30000) flown.push(...arcPoints(o.lat, o.lon, first[0], first[1], 24));
    flown.push(...st.track, [st.fix.lat, st.fix.lon]);
    if (v.mode === 'est') flown.push(...arcPoints(st.fix.lat, st.fix.lon, v.lat, v.lon, 16));
    else flown.push([v.lat, v.lon]);
    path(flown, '#f5b942', 2.5);
  }

  // 공항
  ctx.font = '650 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  const po = P(o.lat, o.lon), pd = P(d.lat, d.lon);
  for (const [ap, q, other] of [[o, po, pd], [d, pd, po]]) {
    if (!q[2]) continue;
    ctx.fillStyle = '#060a13';
    ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, 7); ctx.fill();
    ctx.fillStyle = '#edf1f7';
    ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, 7); ctx.fill();
    // 두 공항이 화면에서 가까우면 이름표가 겹치지 않게 서로 반대쪽에 둔다.
    const below = q[1] > other[1] || (q[1] === other[1] && ap === d);
    const ty = q[1] + (below ? 21 : -11);
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,10,19,.85)';
    ctx.strokeText(ap.iata, q[0], ty);
    ctx.fillText(ap.iata, q[0], ty);
  }

  // 비행기
  if (has) {
    const q = P(v.lat, v.lon);
    if (q[2]) {
      let ang = 0;
      if (v.course !== null) {
        const ahead = direct(v.lat, v.lon, v.course, 40000);
        const a = P(ahead.lat, ahead.lon);
        ang = Math.atan2(a[0] - q[0], -(a[1] - q[1]));
      }
      const guess = v.mode === 'est' || v.mode === 'stale';
      ctx.save();
      ctx.translate(q[0], q[1]);
      if (guess) {
        ctx.strokeStyle = 'rgba(245,185,66,.8)'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(0, 0, 21, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.rotate(ang);
      ctx.shadowColor = 'rgba(245,185,66,.9)'; ctx.shadowBlur = 14;
      ctx.fillStyle = guess ? 'rgba(255,255,255,.7)' : '#fff';
      ctx.fill(PLANE);
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(6,10,19,.6)';
      ctx.stroke(PLANE);
      ctx.restore();
    }
  }
}

// ───────── 숫자 표시 ─────────
const fmt = new Intl.NumberFormat('ko-KR');
const kmText = (m) => {
  const km = m / 1000;
  return fmt.format(km >= 1000 ? Math.round(km / 10) * 10 : Math.round(km));
};
const ageText = (s) => (s < 90 ? `${Math.round(s)}초` : s < 5400 ? `${Math.round(s / 60)}분` : `${Math.floor(s / 3600)}시간 ${Math.round((s % 3600) / 60)}분`);
function setValue(el, parts) {
  el.textContent = '';
  for (const [text, unit] of parts) {
    const b = document.createElement('b'); b.textContent = text; el.append(b);
    if (unit) { const u = document.createElement('small'); u.textContent = unit; el.append(u); }
  }
}

function tick() {
  if (!tracker) return;
  const v = tracker.view(clock());
  const status = $('status');
  status.dataset.mode = geoError && v.mode === 'wait' ? 'error' : v.mode;
  if (v.mode === 'wait') status.textContent = geoError || '위성 신호를 찾는 중입니다. 기기를 창가에 가까이 두세요.';
  else if (v.mode === 'live') status.textContent = `GPS 수신 중, 오차 약 ${fmt.format(Math.round(v.acc))} m`;
  else if (v.mode === 'coast') status.textContent = `신호가 잠시 끊겼습니다. 마지막 수신 ${ageText(v.age)} 전`;
  else if (v.mode === 'est') status.textContent = `추정 위치입니다. 마지막 수신 ${ageText(v.age)} 전`;
  else status.textContent = `마지막 수신 ${ageText(v.age)} 전 위치입니다.`;

  setValue($('rem'), [[kmText(v.rem), 'km']]);
  $('rem-note').textContent = `전체 ${kmText(v.total)} km`;

  const eta = $('eta'), note = $('eta-note');
  if (v.etaKind === 'arrived') { setValue(eta, [['도착', '']]); note.textContent = ''; }
  else if (v.etaKind === 'soon') { setValue(eta, [['곧 도착', '']]); note.textContent = ''; }
  else if (v.eta === null) { setValue(eta, [['-', '']]); note.textContent = '속도를 알 수 없습니다'; }
  else {
    const min = Math.max(1, Math.round(v.eta / 60));
    setValue(eta, min >= 60 ? [[String(Math.floor(min / 60)), '시간'], [String(min % 60), '분']] : [[String(min), '분']]);
    note.textContent = v.etaKind === 'plan' ? '이륙 전 예상' : v.mode === 'est' ? '마지막 속도 기준 추정' : '지금 속도 기준';
  }

  const pct = Math.round(v.progress * 100);
  $('leg-pct').textContent = v.mode === 'wait' ? '' : `${pct}% 왔습니다`;
  $('bar-fill').style.width = `${(v.progress * 100).toFixed(1)}%`;
  $('bar').setAttribute('aria-valuenow', String(pct));
  $('speed').textContent = v.v === null ? '-' : `${fmt.format(Math.round((v.v * 3.6) / 10) * 10)} km/h`;
  $('alt').textContent = v.alt === null ? '-' : `${fmt.format(Math.round(v.alt / 100) * 100)} m`;
  draw(v);
}

// ───────── 위치 수신 ─────────
function onFix(f) {
  geoError = '';
  const first = !tracker.state.fix;
  const r = tracker.push(f);
  if (r === 'ok' || r === 'reanchored') save(first); // 첫 위치는 바로 저장한다
}

function gpsSource() {
  if (!('geolocation' in navigator)) { geoError = '이 브라우저는 위치 기능을 지원하지 않습니다.'; return () => {}; }
  const id = navigator.geolocation.watchPosition(
    (p) => {
      const c = p.coords, now = Date.now();
      // 기기 시각과 크게 어긋난 타임스탬프는 믿지 않는다.
      const t = Math.abs(p.timestamp - now) < 300000 ? p.timestamp : now;
      onFix({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, spd: c.speed, hdg: c.heading, t });
      tick();
    },
    (e) => {
      geoError = e.code === 1
        ? '위치 권한이 꺼져 있습니다. 브라우저 설정에서 이 사이트의 위치 사용을 허용하세요.'
        : '위성 신호를 찾는 중입니다. 기기를 창가에 가까이 두세요.';
      tick();
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

// 실제 비행 없이 화면을 볼 수 있게, 약간 휜 항로를 600배속으로 흘려보낸다.
function demoSource() {
  const { o, d } = flight;
  const whole = inverse(o.lat, o.lon, d.lat, d.lon);
  const midway = direct(o.lat, o.lon, whole.azi1, whole.dist / 2);
  const bend = direct(midway.lat, midway.lon, (whole.azi1 + 270) % 360, whole.dist * 0.04);
  const l1 = inverse(o.lat, o.lon, bend.lat, bend.lon), l2 = inverse(bend.lat, bend.lon, d.lat, d.lon);
  const speed = 245, rate = 600, t0 = Date.now(), sim0 = Date.now();
  clock = () => sim0 + (Date.now() - t0) * rate;
  const at = (m) => (m < l1.dist ? direct(o.lat, o.lon, l1.azi1, m) : direct(bend.lat, bend.lon, l2.azi1, Math.min(m - l1.dist, l2.dist)));
  const timer = setInterval(() => {
    const t = clock(), m = ((t - sim0) / 1000) * speed;
    if (m >= l1.dist + l2.dist) { // 도착 후에는 공항에 서 있는 위치를 계속 보낸다
      onFix({ lat: d.lat, lon: d.lon, acc: 10, alt: 0, spd: 0, hdg: null, t });
      return;
    }
    const p = at(m), q = at(m + 500);
    onFix({ lat: p.lat, lon: p.lon, acc: 12, alt: 11300, spd: speed, hdg: inverse(p.lat, p.lon, q.lat, q.lon).azi1, t });
  }, 100);
  return () => { clearInterval(timer); clock = () => Date.now(); };
}

// ───────── 화면 켜짐 유지, 저장 ─────────
let wake = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch { /* 지원하지 않거나 거부됨 */ }
}

function save(force) {
  if (!tracker || isDemo) return;
  const now = Date.now();
  if (!force && now - lastSave < 5000) return;
  lastSave = now;
  try { localStorage.setItem(STORE, JSON.stringify({ o: flight.o, d: flight.d, s: tracker.state, at: now })); } catch { /* 저장 공간 없음 */ }
}

document.addEventListener('visibilitychange', () => {
  if (!tracker) return;
  if (document.visibilityState === 'hidden') { save(true); return; }
  // 화면이 다시 켜지면 수신을 새로 걸고 화면 유지도 다시 잡는다.
  keepAwake();
  if (!isDemo) { source?.(); source = gpsSource(); }
  tick();
});
window.addEventListener('pagehide', () => save(true));

// ───────── 비행 시작과 종료 ─────────
function begin(o, d, saved, demo) {
  flight = { o, d };
  isDemo = !!demo;
  follow = false;
  geoError = '';
  tracker = createTracker(o, d, saved);
  $('setup').hidden = true;
  $('flight').hidden = false;
  $('leg-from').textContent = o.iata;
  $('leg-to').textContent = d.iata;
  $('view').textContent = '내 주변 보기';
  baseKey = '';
  source = demo ? demoSource() : gpsSource();
  save(true);
  keepAwake();
  tick();
  ticker = setInterval(tick, demo ? 100 : 1000);
}

function finish() {
  source?.(); source = null;
  clearInterval(ticker);
  wake?.release?.().catch(() => {}); wake = null;
  if (!isDemo) localStorage.removeItem(STORE);
  tracker = null; flight = null; isDemo = false;
  $('flight').hidden = true;
  $('setup').hidden = false;
  baseKey = '';
  draw();
}

$('view').addEventListener('click', () => {
  follow = !follow;
  $('view').textContent = follow ? '전체 경로 보기' : '내 주변 보기';
  tick();
});

let armTimer = 0;
$('end').addEventListener('click', (e) => {
  const b = e.currentTarget;
  if (!b.classList.contains('armed')) {
    b.classList.add('armed'); b.textContent = '한 번 더 누르면 종료';
    armTimer = setTimeout(() => { b.classList.remove('armed'); b.textContent = '비행 종료'; }, 4000);
    return;
  }
  clearTimeout(armTimer);
  b.classList.remove('armed'); b.textContent = '비행 종료';
  finish();
});

// ───────── 공항 고르기 ─────────
const picked = { from: null, to: null };
const placeOf = (a) => (a.ko ? a.ko.split(' ')[0] : a.city || a.name);

function search(text) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const code = q.toUpperCase();
  const hits = [];
  for (const a of airports) {
    let rank = -1;
    if (a.iata === code) rank = 0;
    else if (a.ko && a.ko.split(' ').some((w) => w.startsWith(q))) rank = 1;
    else if (q.length <= 3 && a.iata.startsWith(code)) rank = 2;
    else if (a.city.toLowerCase().startsWith(q)) rank = 3;
    else if (q.length >= 3 && (a.name.toLowerCase().includes(q) || a.city.toLowerCase().includes(q))) rank = 4;
    if (rank >= 0) hits.push([rank, a]);
  }
  hits.sort((x, y) => x[0] - y[0] || (y[1].ko ? 1 : 0) - (x[1].ko ? 1 : 0));
  return hits.slice(0, 6).map((h) => h[1]);
}

function wireField(key) {
  const input = $(key), list = $(`${key}-list`);
  const close = () => { list.hidden = true; list.textContent = ''; };
  const choose = (a) => { picked[key] = a; input.value = `${placeOf(a)} (${a.iata})`; close(); $('error').textContent = ''; };
  input.addEventListener('input', () => {
    picked[key] = null;
    const found = search(input.value);
    list.textContent = '';
    for (const a of found) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button';
      for (const [cls, text] of [['code', a.iata], ['place', placeOf(a)], ['name', `${a.name}, ${a.cc}`]]) {
        const s = document.createElement('span'); s.className = cls; s.textContent = text; b.append(s);
      }
      b.addEventListener('click', () => choose(a));
      li.append(b); list.append(li);
    }
    list.hidden = !found.length;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && !list.hidden) { e.preventDefault(); list.querySelector('button')?.click(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (!list.contains(document.activeElement)) close(); }, 150));
  return { resolve: () => picked[key] || (search(input.value)[0] && (choose(search(input.value)[0]), picked[key])) || null };
}
const fields = { from: wireField('from'), to: wireField('to') };

function readForm() {
  const o = fields.from.resolve(), d = fields.to.resolve();
  if (!o) { $('error').textContent = '출발 공항을 입력하고 목록에서 고르세요.'; $('from').focus(); return null; }
  if (!d) { $('error').textContent = '도착 공항을 입력하고 목록에서 고르세요.'; $('to').focus(); return null; }
  if (o.iata === d.iata) { $('error').textContent = '출발 공항과 도착 공항이 같습니다.'; $('to').focus(); return null; }
  $('error').textContent = '';
  return [o, d];
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const od = readForm();
  if (od) begin(od[0], od[1], null, false);
});
$('demo').addEventListener('click', () => {
  const byCode = (c) => airports.find((a) => a.iata === c);
  const o = picked.from || byCode('ICN'), d = picked.to || byCode('LAX');
  if (o && d && o.iata !== d.iata) begin(o, d, null, true);
});

// ───────── 시작 ─────────
async function boot() {
  window.addEventListener('resize', resize);
  resize();
  const [ap, ld] = await Promise.all([
    fetch('data/airports.json').then((r) => r.json()),
    fetch('data/land.json').then((r) => r.json()),
  ]);
  airports = ap.map(([iata, name, city, cc, lat, lon, ko]) => ({ iata, name, city, cc, lat, lon, ko }));
  land = ld;
  baseKey = '';

  // 진행 중이던 비행이 있으면 이어서 한다(하루 넘게 지난 기록은 버린다).
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE)); } catch { /* 손상된 기록 */ }
  if (saved && saved.o && saved.d && saved.s && Date.now() - saved.at < 86400000) begin(saved.o, saved.d, saved.s, false);
  else { localStorage.removeItem(STORE); draw(); }

  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      for (let i = 0; i < 40; i++) {
        if (await caches.match('data/land.json')) {
          const el = $('offline');
          el.textContent = '오프라인 준비가 끝났습니다. 이제 인터넷 없이도 열립니다.';
          el.classList.add('ready');
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch { /* 오프라인 저장 불가: 안내 문구를 그대로 둔다 */ }
  }
}
boot();
