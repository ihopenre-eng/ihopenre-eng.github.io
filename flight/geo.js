// WGS84 측지 계산과 태양 위치. 브라우저와 Node 양쪽에서 쓰는 순수 함수만 둔다.
const A = 6378137;
const F = 1 / 298.257223563;
const B = A * (1 - F);
const RAD = Math.PI / 180;
const MEAN_R = 6371008.8;

const norm360 = (d) => ((d % 360) + 360) % 360;

function sphericalInverse(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const dist = 2 * MEAN_R * Math.asin(Math.min(1, Math.sqrt(h)));
  const azi1 = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / RAD;
  return { dist, azi1: norm360(azi1) };
}

// Vincenty 역문제: 두 점 사이 타원체 거리(m)와 출발 방위각(도).
// 대척점 근처에서 수렴하지 않으면 구면 근사로 내려간다.
export function inverse(lat1, lon1, lat2, lon2) {
  if (lat1 === lat2 && lon1 === lon2) return { dist: 0, azi1: 0 };
  const L = (((lon2 - lon1 + 540) % 360) - 180) * RAD;
  const U1 = Math.atan((1 - F) * Math.tan(lat1 * RAD));
  const U2 = Math.atan((1 - F) * Math.tan(lat2 * RAD));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lam = L, sS, cS, sig, cSqA, c2SM, sLam, cLam;
  for (let i = 0; ; i++) {
    if (i === 200) return sphericalInverse(lat1, lon1, lat2, lon2);
    sLam = Math.sin(lam); cLam = Math.cos(lam);
    sS = Math.hypot(cU2 * sLam, cU1 * sU2 - sU1 * cU2 * cLam);
    if (sS === 0) return { dist: 0, azi1: 0 };
    cS = sU1 * sU2 + cU1 * cU2 * cLam;
    sig = Math.atan2(sS, cS);
    const sA = (cU1 * cU2 * sLam) / sS;
    cSqA = 1 - sA * sA;
    c2SM = cSqA === 0 ? 0 : cS - (2 * sU1 * sU2) / cSqA;
    const C = (F / 16) * cSqA * (4 + F * (4 - 3 * cSqA));
    const next = L + (1 - C) * F * sA * (sig + C * sS * (c2SM + C * cS * (-1 + 2 * c2SM * c2SM)));
    const done = Math.abs(next - lam) < 1e-12;
    lam = next;
    if (Math.abs(lam) > Math.PI) return sphericalInverse(lat1, lon1, lat2, lon2);
    if (done) break;
  }
  const uSq = (cSqA * (A * A - B * B)) / (B * B);
  const AA = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const BB = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const dSig = BB * sS * (c2SM + (BB / 4) * (cS * (-1 + 2 * c2SM * c2SM) - (BB / 6) * c2SM * (-3 + 4 * sS * sS) * (-3 + 4 * c2SM * c2SM)));
  sLam = Math.sin(lam); cLam = Math.cos(lam);
  return {
    dist: B * AA * (sig - dSig),
    azi1: norm360(Math.atan2(cU2 * sLam, cU1 * sU2 - sU1 * cU2 * cLam) / RAD),
  };
}

// Vincenty 정문제: 한 점에서 방위각 azi(도)로 dist(m) 간 지점.
export function direct(lat, lon, azi, dist) {
  if (!(dist > 0)) return { lat, lon };
  const a1 = azi * RAD, sA1 = Math.sin(a1), cA1 = Math.cos(a1);
  const tU1 = (1 - F) * Math.tan(lat * RAD);
  const cU1 = 1 / Math.hypot(1, tU1), sU1 = tU1 * cU1;
  const sig1 = Math.atan2(tU1, cA1);
  const sA = cU1 * sA1, cSqA = 1 - sA * sA;
  const uSq = (cSqA * (A * A - B * B)) / (B * B);
  const AA = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const BB = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  let sig = dist / (B * AA), c2SM, sS, cS;
  for (let i = 0; i < 100; i++) {
    c2SM = Math.cos(2 * sig1 + sig); sS = Math.sin(sig); cS = Math.cos(sig);
    const dSig = BB * sS * (c2SM + (BB / 4) * (cS * (-1 + 2 * c2SM * c2SM) - (BB / 6) * c2SM * (-3 + 4 * sS * sS) * (-3 + 4 * c2SM * c2SM)));
    const next = dist / (B * AA) + dSig;
    const done = Math.abs(next - sig) < 1e-12;
    sig = next;
    if (done) break;
  }
  c2SM = Math.cos(2 * sig1 + sig); sS = Math.sin(sig); cS = Math.cos(sig);
  const t = sU1 * sS - cU1 * cS * cA1;
  const lat2 = Math.atan2(sU1 * cS + cU1 * sS * cA1, (1 - F) * Math.hypot(sA, t));
  const lam = Math.atan2(sS * sA1, cU1 * cS - sU1 * sS * cA1);
  const C = (F / 16) * cSqA * (4 + F * (4 - 3 * cSqA));
  const L = lam - (1 - C) * F * sA * (sig + C * sS * (c2SM + C * cS * (-1 + 2 * c2SM * c2SM)));
  return { lat: lat2 / RAD, lon: ((lon + L / RAD + 540) % 360) - 180 };
}

// 지도에 그릴 대권 경로의 중간 점들(구면 보간, 표시용).
export function arcPoints(lat1, lon1, lat2, lon2, n) {
  const v = (la, lo) => [Math.cos(la * RAD) * Math.cos(lo * RAD), Math.cos(la * RAD) * Math.sin(lo * RAD), Math.sin(la * RAD)];
  const a = v(lat1, lon1), b = v(lat2, lon2);
  const w = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const k1 = w < 1e-9 ? 1 - t : Math.sin((1 - t) * w) / Math.sin(w);
    const k2 = w < 1e-9 ? t : Math.sin(t * w) / Math.sin(w);
    const x = k1 * a[0] + k2 * b[0], y = k1 * a[1] + k2 * b[1], z = k1 * a[2] + k2 * b[2];
    out.push([Math.atan2(z, Math.hypot(x, y)) / RAD, Math.atan2(y, x) / RAD]);
  }
  return out;
}

// 태양이 머리 위에 있는 지점(위도, 경도). 낮과 밤 경계를 그리는 데 쓴다. 오차 1도 안쪽.
export function subsolar(ms) {
  const d = ms / 86400000 - 10957.5; // J2000.0 기준 일수
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / RAD;
  const dec = Math.asin(Math.sin(e) * Math.sin(l)) / RAD;
  const gmst = norm360(280.46061837 + 360.98564736629 * d);
  return { lat: dec, lon: ((ra - gmst + 540) % 360 + 360) % 360 - 180 };
}
