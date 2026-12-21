// 별포 BYEOLPO — vehicles/art/extras.js
// 차종별 추가 부품: 트럭 적재함·범퍼, 버스 지붕 냉방기, SUV 루프레일·휠 아치 클래딩, 측면 패치(흡기구·문),
// 앞·뒷면 아틀라스 데칼(행선판), 테일 라이트바, 스쿠터(부품 조합).

import { Buf, blob, box, tube, strip, v3, lerp, makeXf } from './geo.js';
import { COL, MR, project, patch, castFace, sub, sideLine, buildWheel } from './parts.js';

/** 측면 패치(양쪽 또는 한쪽): {quad:[[z,y]x4], col, mr, slats?, side?: 'L'|'R'} */
export function sidePatches(B, hit, list) {
  for (const p of list || []) {
    for (const sgn of [1, -1]) {
      if (p.side && p.side !== (sgn > 0 ? 'L' : 'R')) continue;
      const G = project(hit, sgn > 0 ? 'left' : 'right', p.quad, 8, 4);
      if (!G) continue;
      patch(B.trim, G, 0.003, () => [p.col || COL.gap, p.mr || MR.plastic]);
      for (let k = 0; k < (p.slats || 0); k++) {
        const v = (k + 0.5) / p.slats;
        sub(B.trim, G, 0.04, 0.96, v - 0.06, v + 0.06, 0.009, COL.black, MR.gloss, 6, 1);
      }
    }
  }
}

/** 앞·뒷면 아틀라스 데칼: {kind, quad:[[x,y]x4]} → 아틀라스 버퍼 */
export function faceDecals(A, hit, list, face, uvOf) {
  for (const dc of list || []) {
    const G = project(hit, face, dc.quad, 8, 2);
    if (!G) continue;
    const uv = uvOf(dc.kind);
    const nv = 2, nu = 8;
    const base = A.count;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      A.vert(v3.madd(G.P[j][i], G.N[j][i], 0.004), G.N[j][i], lerp(uv[0], uv[2], i / nu), lerp(uv[1], uv[3], j / nv), [1, 1, 1]);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
      const fn = v3.cross(v3.sub(G.P[j][i + 1], G.P[j][i]), v3.sub(G.P[j + 1][i], G.P[j][i]));
      if (v3.dot(fn, G.N[j][i]) > 0) A.quad(a, b, c, d); else A.quad(a, d, c, b);
    }
  }
}

/** 테일 라이트바: 뒷면 가운데를 가로지르는 발광 띠 + 검은 바탕 */
export function tailBar(B, hit, t) {
  const pts = [], nrm = [];
  for (let k = 0; k <= 16; k++) {
    const x = lerp(-t.x, t.x, k / 16);
    const h = castFace(hit, 'rear', [x, t.y]);
    if (h) { pts.push(h.p); nrm.push(h.n); }
  }
  if (pts.length < 2) return;
  strip(B.trim, pts, nrm, t.w + 0.016, 0.004, COL.black, MR.gloss);
  strip(B.tail, pts, nrm, t.w, 0.007, [1, 1, 1], null);
}

/** 휠 아치 둘레 검은 클래딩(SUV) */
export function archTrim(B, hit, D) {
  for (const A of D.arches) {
    const pts = [];
    for (let k = 0; k <= 18; k++) {
      const t = Math.PI * (k / 18);
      const r = A.r + D.archTrim / 2;
      pts.push([A.z + r * Math.cos(t), A.y + r * Math.sin(t)]);
    }
    // 아래 끝은 차체 하단까지 수직으로
    sideLine(B.trim, hit, pts, D.archTrim, D.colors.blackPlastic, MR.plastic, 0.006, 0.04);
  }
}

/** 루프레일: 지붕 양쪽 가장자리를 따라 띄운 막대 + 발 */
export function roofRails(B, hit, D) {
  const R = D.roofRails;
  for (const sgn of [1, -1]) {
    const pts = [], nrm = [];
    let xEdge = null;
    for (let k = 0; k <= 14; k++) {
      const z = lerp(R.z0, R.z1, k / 14);
      // 지붕 가장자리 찾기: 위에서 쏴서 맞는 가장 바깥 x
      if (xEdge === null) {
        for (let x = 0.4; x < 1.2; x += 0.02) { const h = hit.cast([sgn * x, 30, z], 1, -1); if (!h || h.p[1] < D.dims.height - 0.12) { xEdge = x - 0.02; break; } }
        if (xEdge === null) xEdge = 0.7;
      }
      const h = hit.cast([sgn * (xEdge - R.inset), 30, z], 1, -1);
      if (h) { pts.push(v3.add(h.p, [0, 0.045, 0])); nrm.push([0, 1, 0]); }
    }
    if (pts.length < 2) continue;
    // 레일(상자 단면 띠)
    strip(B.trim, pts, nrm, 0.035, 0, COL.black, MR.plastic, 0.03);
    for (const k of [1, Math.floor(pts.length / 2), pts.length - 2]) {
      box(B.trim, [pts[k][0], pts[k][1] - 0.03, pts[k][2]], [0.018, 0.03, 0.035], COL.black, MR.plastic);
    }
  }
}

/** 트럭 앞 범퍼(검은 플라스틱 막대) */
export function truckBumper(B, D) {
  const b = D.bumper;
  const w = D.dims.width / 2 - 0.03;
  box(B.trim, [0, b.y, b.z - b.d / 2], [w, b.h, b.d / 2], [0.05, 0.05, 0.055], MR.plastic);
  box(B.trim, [0, b.y - b.h - 0.04, b.z - b.d], [w - 0.15, 0.04, 0.02], COL.black, MR.plastic);
}

/** 1톤 트럭 적재함: 바닥·옆문짝(가로 리브)·뒷문·앞판+보호대·프레임·흙받이·뒤 램프·범퍼 */
export function truckBed(B, D, lod = 0) {
  const b = D.bed, d = D.dims;
  const zc = (b.z0 + b.z1) / 2, hz = (b.z1 - b.z0) / 2;
  const P = B.paint, T = B.trim;
  const white = [0.95, 0.95, 0.95];
  // 프레임 레일·크로스멤버
  const rz0 = b.z0 + 0.12, rz1 = b.z1 + 1.2;
  for (const x of [-0.42, 0.42]) box(T, [x, 0.62, (rz0 + rz1) / 2], [0.04, 0.08, (rz1 - rz0) / 2], COL.black, MR.plastic);
  for (const zz of [b.z0 + 0.4, (b.z0 + b.z1) / 2, b.z1 - 0.3]) box(T, [0, 0.66, zz], [0.42, 0.03, 0.03], COL.black, MR.plastic);
  // 바닥판
  box(P, [0, b.floorY - 0.04, zc], [b.half, 0.04, hz], white);
  box(T, [0, b.floorY + 0.002, zc], [b.half - 0.05, 0.002, hz - 0.03], [0.12, 0.12, 0.13], MR.steel);
  // 옆 문짝(양쪽) + 리브
  for (const s of [1, -1]) {
    box(P, [s * (b.half - 0.015), b.floorY + b.sideH / 2, zc], [0.015, b.sideH / 2, hz], white);
    if (lod === 0) {
      for (const yy of [0.25, 0.5, 0.75]) box(P, [s * (b.half + 0.002), b.floorY + b.sideH * yy, zc], [0.008, 0.012, hz - 0.02], white);
      // 문짝 경첩 선(세로 틈)
      for (const zz of [b.z0 + hz * 0.66, b.z0 + hz * 1.33]) box(T, [s * (b.half + 0.003), b.floorY + b.sideH / 2, zz], [0.004, b.sideH / 2 - 0.01, 0.004], COL.gap, MR.plastic);
    }
    // 흙받이(뒷바퀴 위) + 휠 하우스
    const za = -d.wheelbase / 2;
    box(T, [s * (d.track / 2), b.floorY - 0.12, za], [d.wheelWidth / 2 + 0.06, 0.012, d.wheelRadius + 0.12], COL.black, MR.plastic);
    box(T, [s * (d.track / 2 + d.wheelWidth / 2 + 0.05), b.floorY - 0.34, za - d.wheelRadius - 0.1], [0.005, 0.22, 0.012], COL.black, MR.rubber);
  }
  // 뒷문
  box(P, [0, b.floorY + b.sideH / 2, b.z0 + 0.015], [b.half, b.sideH / 2, 0.015], white);
  if (lod === 0) for (const yy of [0.3, 0.7]) box(P, [0, b.floorY + b.sideH * yy, b.z0 - 0.002], [b.half - 0.03, 0.012, 0.008], white);
  // 앞판 + 사다리 보호대
  box(P, [0, b.floorY + b.sideH / 2, b.z1 - 0.015], [b.half, b.sideH / 2, 0.015], white);
  if (lod === 0) {
    const yTop = b.headH;
    for (const s of [1, -1]) tube(T, [s * (b.half - 0.04), b.floorY + b.sideH, b.z1 - 0.03], [s * (b.half - 0.04), yTop, b.z1 - 0.03], 0.022, 6, COL.black, MR.plastic, true);
    tube(T, [-(b.half - 0.04), yTop, b.z1 - 0.03], [b.half - 0.04, yTop, b.z1 - 0.03], 0.022, 6, COL.black, MR.plastic, true);
    for (let k = 1; k < 6; k++) {
      const x = lerp(-(b.half - 0.04), b.half - 0.04, k / 6);
      tube(T, [x, b.floorY + b.sideH, b.z1 - 0.03], [x, yTop, b.z1 - 0.03], 0.012, 5, COL.black, MR.plastic, false);
    }
  } else {
    box(T, [0, (b.floorY + b.sideH + b.headH) / 2, b.z1 - 0.03], [b.half - 0.04, (b.headH - b.floorY - b.sideH) / 2, 0.01], [0.03, 0.03, 0.03], MR.plastic);
  }
  // 뒤 범퍼·램프 받침
  box(T, [0, 0.5, b.z0 + 0.06], [b.half - 0.1, 0.05, 0.04], COL.black, MR.plastic);
  for (const s of [1, -1]) {
    box(T, [s * (b.half - 0.2), 0.62, b.z0 + 0.02], [0.16, 0.06, 0.03], COL.black, MR.plastic);
    box(B.tail, [s * (b.half - 0.24), 0.62, b.z0 - 0.012], [0.07, 0.04, 0.004], [1, 1, 1]);
    box(T, [s * (b.half - 0.1), 0.62, b.z0 - 0.012], [0.035, 0.04, 0.004], COL.amber, MR.reflector);
    if (B.glass) box(B.glass, [s * (b.half - 0.2), 0.62, b.z0 - 0.02], [0.15, 0.05, 0.004], [0.5, 0.03, 0.03, 0.45]);
  }
}

/** 버스 지붕 냉방기 */
export function roofBox(B, D) {
  const r = D.roofBox, H = D.dims.height;
  blob(B.paint, [0, H + r.h / 2 - 0.02, (r.z0 + r.z1) / 2], [r.half, r.h / 2, (r.z1 - r.z0) / 2], 4, 12, 4, [0.92, 0.92, 0.92]);
  box(B.trim, [0, H + r.h - 0.005, (r.z0 + r.z1) / 2], [r.half * 0.7, 0.004, (r.z1 - r.z0) / 2 * 0.8], [0.06, 0.06, 0.065], MR.plastic);
}

// ---------------------------------------------------------------------------------------------
// 스쿠터 — 소리 125
// ---------------------------------------------------------------------------------------------
export function buildScooter(D, B, lod = 0) {
  const d = D.dims;
  const zw = d.wheelbase / 2;            // 0.66
  const white = [0.95, 0.95, 0.95];
  const nu = lod === 0 ? 16 : 8, nv = lod === 0 ? 8 : 4;
  // 앞 쉴드(포크 각도로 뒤로 기움): 앞면은 볼록, 뒤(다리 쪽)는 오목하게 감싼다
  blob(B.paint, [0, 0, 0], [0.22, 0.38, 0.11], 2.6, nu, nv, white, null, (p, n) => {
    p[2] -= 0.9 * p[0] * p[0];                     // 양옆이 뒤로 감김
    makeXf({ rx: -0.36, t: [0, 0.64, 0.47] })(p, n);
  });
  // 쉴드 아래 → 발판으로 이어지는 앞치마
  blob(B.paint, [0, 0, 0], [0.17, 0.08, 0.12], 2.6, nu, nv / 2, white, null, makeXf({ rx: 0.4, t: [0, 0.33, 0.36] }));
  // 핸들 커버
  blob(B.paint, [0, 0, 0], [0.14, 0.075, 0.11], 2.4, nu, nv, white, null, makeXf({ rx: -0.15, t: [0, 0.99, 0.43] }));
  // 앞 흙받이
  blob(B.paint, [0, 0, 0], [0.08, 0.035, 0.2], 2.4, nu, nv / 2, white, null, makeXf({ rx: 0.12, t: [0, d.wheelRadius + 0.27, zw + 0.02] }));
  // 발판
  box(B.paint, [0, 0.27, 0.06], [0.17, 0.04, 0.33], white);
  box(B.trim, [0, 0.312, 0.06], [0.15, 0.004, 0.29], COL.black, MR.rubber);
  // 뒤 차체(시트 아래)
  blob(B.paint, [0, 0, 0], [0.175, 0.21, 0.45], 2.5, nu, nv, white, null, makeXf({ rx: 0.08, t: [0, 0.53, -0.38] }));
  // 시트
  blob(B.trim, [0, 0, 0], [0.155, 0.06, 0.4], 2.8, nu, nv / 2, COL.seat, MR.fabric, makeXf({ rx: 0.05, t: [0, 0.78, -0.33] }));
  // 뒤 흙받이·스윙암·머플러
  blob(B.trim, [0, 0, 0], [0.07, 0.025, 0.17], 2.4, 8, 4, COL.black, MR.plastic, makeXf({ rx: -0.25, t: [0, 0.47, -zw - 0.05] }));
  box(B.trim, [0.08, 0.3, -0.48], [0.06, 0.08, 0.22], [0.08, 0.08, 0.085], MR.satin);
  tube(B.trim, [-0.13, 0.3, -0.26], [-0.13, 0.37, -0.84], 0.05, lod === 0 ? 10 : 6, COL.black, MR.plastic, true);
  tube(B.trim, [-0.13, 0.37, -0.84], [-0.13, 0.38, -0.9], 0.03, 8, COL.chrome, MR.chrome, true);
  // 포크
  for (const s of [1, -1]) tube(B.trim, [s * 0.065, d.wheelRadius, zw], [s * 0.055, 0.78, 0.5], 0.02, 6, [0.1, 0.1, 0.11], MR.satin, true);
  // 핸들바·그립·미러
  tube(B.trim, [-0.32, 1.03, 0.4], [0.32, 1.03, 0.4], 0.012, 6, COL.black, MR.plastic, true);
  for (const s of [1, -1]) {
    tube(B.trim, [s * 0.26, 1.03, 0.4], [s * 0.37, 1.03, 0.4], 0.018, 8, COL.rubber, MR.rubber, true);
    tube(B.trim, [s * 0.24, 1.05, 0.4], [s * 0.29, 1.2, 0.41], 0.007, 5, COL.black, MR.plastic, false);
    blob(B.trim, [s * 0.3, 1.22, 0.41], [0.05, 0.032, 0.012], 2.6, 8, 4, COL.black, MR.plastic);
    // 방향지시등(호박색)
    box(B.trim, [s * 0.12, 0.98, 0.53], [0.03, 0.012, 0.012], COL.amber, MR.reflector);
    box(B.trim, [s * 0.1, 0.62, -0.83], [0.025, 0.012, 0.01], COL.amber, MR.reflector);
  }
  // 전조등(핸들 커버 앞) + 테일램프
  box(B.trim, [0, 0.99, 0.535], [0.075, 0.035, 0.012], [0.42, 0.43, 0.45], MR.reflector);
  box(B.head, [0, 0.99, 0.55], [0.05, 0.02, 0.004], [1, 1, 1]);
  if (B.glass) box(B.glass, [0, 0.99, 0.553], [0.08, 0.04, 0.006], [0.9, 0.92, 0.95, 0.15]);
  box(B.trim, [0, 0.63, -0.82], [0.075, 0.03, 0.012], COL.redBack, MR.gloss);
  box(B.tail, [0, 0.63, -0.834], [0.06, 0.018, 0.004], [1, 1, 1]);
  if (B.glass) box(B.glass, [0, 0.63, -0.838], [0.078, 0.032, 0.005], [0.5, 0.02, 0.02, 0.5]);
  // 손잡이(그랩 레일)
  tube(B.trim, [-0.12, 0.84, -0.6], [0.12, 0.84, -0.6], 0.012, 6, COL.silver, MR.alloy, true);
  for (const s of [1, -1]) tube(B.trim, [s * 0.12, 0.84, -0.6], [s * 0.13, 0.76, -0.38], 0.012, 6, COL.silver, MR.alloy, false);
}

/** 스쿠터 번호판(뒤, 브래킷) — 아틀라스 버퍼에 */
export function scooterPlate(A, T, uv) {
  const c = [0, 0.47, -0.88], hw = 0.13, hh = 0.035;
  box(T, [0, 0.47, -0.875], [hw + 0.012, hh + 0.012, 0.004], COL.black, MR.plastic);
  box(T, [0, 0.55, -0.84], [0.012, 0.06, 0.03], COL.black, MR.plastic);
  const n = [0, 0, -1];
  const b = A.count;
  A.vert([c[0] + hw, c[1] - hh, c[2] - 0.006], n, uv[0], uv[1], [1, 1, 1]);
  A.vert([c[0] - hw, c[1] - hh, c[2] - 0.006], n, uv[2], uv[1], [1, 1, 1]);
  A.vert([c[0] - hw, c[1] + hh, c[2] - 0.006], n, uv[2], uv[3], [1, 1, 1]);
  A.vert([c[0] + hw, c[1] + hh, c[2] - 0.006], n, uv[0], uv[3], [1, 1, 1]);
  A.quad(b, b + 1, b + 2, b + 3);
}

export { Buf, buildWheel };
