// 위치 수신값을 받아 "얼마나 왔는지"를 계산한다. 화면과 무관한 순수 로직.
import { inverse, direct } from './geo.js';

const MAX_SPEED = 360;      // m/s. 여객기가 낼 수 없는 속도의 이동은 튄 값으로 본다
const CRUISE = 236;         // m/s. 이륙 전 예상 시간에 쓰는 평균 순항 속도(약 850km/h)
const COAST_LIMIT = 120;    // 초. 이 시간까지는 마지막 속도와 방향으로 이어서 그린다
const TRACK_STEP = 15000;   // m. 지나온 길을 이 간격으로 남긴다

const num = (v) => typeof v === 'number' && Number.isFinite(v);

export function createTracker(origin, dest, saved) {
  const total = inverse(origin.lat, origin.lon, dest.lat, dest.lon).dist;
  const s = saved || { fix: null, anchor: null, ref: null, flown: 0, v: null, course: null, track: [], suspect: null, suspectN: 0 };
  const gap = (a, b) => inverse(a.lat, a.lon, b.lat, b.lon);

  function start(f) {
    s.fix = f; s.anchor = f; s.ref = f; s.suspect = null; s.suspectN = 0;
    s.v = num(f.spd) && f.spd >= 0 ? f.spd : null;
    s.course = num(f.hdg) && s.v > 5 ? f.hdg : null;
  }

  // f: { lat, lon, acc, alt, spd, hdg, t(ms) }
  function push(f) {
    if (!num(f.lat) || !num(f.lon) || !num(f.t) || Math.abs(f.lat) > 90) return 'bad';
    if (!num(f.acc)) f.acc = 100;
    if (f.acc > 5000) return 'bad';
    const last = s.fix;
    if (!last) {
      start(f);
      s.flown = gap(origin, f).dist;
      s.track = [[f.lat, f.lon]];
      return 'ok';
    }
    const dt = (f.t - last.t) / 1000;
    if (dt <= 0) return 'bad';
    const g = gap(last, f);

    // 경과 시간에 비해 너무 멀리 뛴 값은 일단 버린다. 화면을 껐다 켠 뒤의 긴 이동은
    // 시간도 그만큼 흘렀으므로 여기 걸리지 않는다.
    if (g.dist > 3000 + f.acc + last.acc && g.dist / dt > MAX_SPEED) {
      const q = s.suspect;
      const agrees = q && f.t > q.t && (gap(q, f).dist < 3000 || gap(q, f).dist / ((f.t - q.t) / 1000) <= MAX_SPEED);
      s.suspectN = agrees ? s.suspectN + 1 : 1;
      s.suspect = f;
      if (s.suspectN < 5) return 'rejected';
      // 새 위치들이 서로 일관되면 이전 위치가 틀렸던 것이다. 뛴 거리는 더하지 않고 옮겨 탄다.
      const firstWasWrong = s.track.length <= 1;
      start(f);
      if (firstWasWrong) { s.flown = gap(origin, f).dist; s.track = [[f.lat, f.lon]]; }
      return 'reanchored';
    }
    s.suspect = null; s.suspectN = 0;

    // 속도와 진행 방향. 기기가 주면 그 값을, 안 주면 5초 이상 떨어진 두 위치로 구한다.
    let sp = num(f.spd) && f.spd >= 0 ? f.spd : null;
    let crs = num(f.hdg) && sp > 5 ? f.hdg : null;
    const rdt = (f.t - s.ref.t) / 1000;
    if (rdt >= 5) {
      const r = gap(s.ref, f);
      if (sp === null) sp = r.dist / rdt;
      if (crs === null && r.dist > 100 + f.acc) crs = inverse(s.ref.lat, s.ref.lon, f.lat, f.lon).azi1;
      s.ref = f;
    }
    if (sp !== null) {
      if (s.v === null || dt > COAST_LIMIT) s.v = sp;
      else s.v += (1 - Math.exp(-dt / 40)) * (sp - s.v);
    }
    if (crs !== null) s.course = crs;

    // 지나온 거리. 제자리 떨림이 쌓이지 않도록 충분히 움직였을 때만 더한다.
    const a = gap(s.anchor, f);
    if (a.dist > Math.max(1000, 4 * f.acc)) {
      s.flown += a.dist;
      s.anchor = f;
      const tp = s.track[s.track.length - 1];
      if (!tp || inverse(tp[0], tp[1], f.lat, f.lon).dist > TRACK_STEP) {
        s.track.push([+f.lat.toFixed(4), +f.lon.toFixed(4)]);
        if (s.track.length > 1500) s.track = s.track.filter((_, i) => i % 2 === 0);
      }
    }
    s.fix = f;
    return 'ok';
  }

  // 지금 시각 기준으로 화면에 보여줄 값.
  function view(now) {
    if (!s.fix) {
      return { mode: 'wait', lat: null, lon: null, course: null, rem: total, flown: 0, progress: 0, total,
        v: null, alt: null, acc: null, age: null, eta: total / CRUISE + 1500, etaKind: 'plan' };
    }
    const fix = s.fix;
    const age = Math.max(0, (now - fix.t) / 1000);
    const v = s.v;
    let pos = fix, mode = age < 20 ? 'live' : 'stale', course = s.course, moved = 0;
    if (age <= COAST_LIMIT) {
      if (v > 20 && course !== null) {
        moved = v * age;
        pos = direct(fix.lat, fix.lon, course, moved);
        if (age >= 20) mode = 'coast';
      }
    } else if (v > 60) {
      // 오래 못 받았으면 마지막 속도로 목적지를 향해 계속 갔다고 가정한다(추정).
      const to = gap(fix, dest);
      moved = Math.min(v * age, to.dist);
      pos = direct(fix.lat, fix.lon, to.azi1, moved);
      mode = 'est';
    }
    const left = inverse(pos.lat, pos.lon, dest.lat, dest.lon);
    if (mode === 'est') course = left.azi1;
    const flown = s.flown + gap(s.anchor, fix).dist + moved;
    const rem = left.dist;
    const progress = flown + rem > 0 ? flown / (flown + rem) : 0;

    let eta = null, etaKind = 'none';
    if (rem < 8000 && !(v > 40)) etaKind = 'arrived';
    else if (v * 3.6 >= 300) { eta = rem / v + 600 * Math.min(1, rem / 300000); etaKind = 'live'; }
    else if (progress < 0.1) { eta = rem / CRUISE + 1500; etaKind = 'plan'; }
    else if (rem < 60000) etaKind = 'soon';

    return { mode, lat: pos.lat, lon: pos.lon, course, rem, flown, progress, total,
      v, alt: num(fix.alt) ? fix.alt : null, acc: fix.acc, age, eta, etaKind };
  }

  return { push, view, state: s, total };
}
