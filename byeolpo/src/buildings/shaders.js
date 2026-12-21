// 별포 BYEOLPO — buildings/shaders.js
// 건물 셰이더 두 개.
//  1) 외피(shell): MeshStandardMaterial 패치. 한 타일의 파사드·측벽·옥상·소품·간판·셔터가 재질 하나다.
//     정점 속성 aMode 로 분기하고, 파사드는 벽 견본(텍스처 배열) 위에 창호 격자·슬래브 띠·얼룩을
//     예전 캔버스 파사드(kit.js facadeTextures)와 같은 규칙으로 절차적으로 그린다(sRGB 공간 합성 → 선형 변환).
//     조명·그림자·환경맵·안개는 표준 재질 그대로.
//  2) 유리 실내(glass): 상점 유리 뒤 방을 레이-상자 교차로 그리는 ShaderMaterial. 방 좌표계(중심·회전·크기·깊이·
//     중간층 깊이·조명색·밝기·상호 번호)가 정점 속성이라 타일의 모든 유리가 메시 하나다.
//     상호별 뒷벽·중간층·시트지는 텍스처 배열(상호 × 3 레이어).

// 모드(aMode)
export const MODE = Object.freeze({ FACADE: 0, SIDE: 1, PROP: 2, SIGN: 3, SHUTTER: 4 });

export const SHELL_VERT_PARS = /* glsl */`
attribute vec4 aA;
attribute vec4 aB;
attribute float aMode;
varying vec2 vBUv;
flat varying vec4 vBA;
flat varying vec4 vBB;
flat varying float vBMode;
`;
export const SHELL_VERT_MAIN = /* glsl */`
vBUv = uv; vBA = aA; vBB = aB; vBMode = aMode;
`;

export const SHELL_FRAG_PARS = /* glsl */`
uniform highp sampler2DArray tBldWall;   // 0..5 파사드 벽 견본(sRGB 텍스처, a = 높이), 6 셔터
uniform highp sampler2DArray tBldSide;   // 0..5 측벽 견본(sRGB 텍스처)
uniform sampler2D tBldSign;              // 간판 아틀라스(sRGB, 창 글자는 알파)
uniform vec2 uBldSwatch[6];              // 벽 견본 한 장의 크기(m)
uniform vec4 uBldWord[9];                // 창 글자 아틀라스 사각형 (u0, v0, u1, v1)
uniform float uBldWordA[9];              // 창 글자 칸의 (가로 / 글자 크기) 와 실제 글자 폭 비
uniform float uBldWordT[9];
uniform float uBldTime;
uniform float uCityLights;
varying vec2 vBUv;
flat varying vec4 vBA;
flat varying vec4 vBB;
flat varying float vBMode;

vec3 bAlbedo; float bRough; float bMetal; vec3 bEmis; vec3 bNTS;

uint bPcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float bHash(uint a, uint b, uint c) { return float(bPcg(a ^ bPcg(b ^ bPcg(c))) >> 8u) * (1.0 / 16777216.0); }
vec3 bLin(vec3 c) { return mix(c * 0.0773993808, pow(c * 0.9478672986 + 0.0521327014, vec3(2.4)), step(0.04045, c)); }
vec3 bEnc(vec3 c) { c = max(c, vec3(0.0)); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

// 걸러진 상자(값, 기울기): [a, b] 안이면 1. 가장자리 폭 ew
vec2 bBox(float x, float a, float b, float ew) {
  float l = (x - a) / ew + 0.5, r = (b - x) / ew + 0.5;
  float cl = clamp(l, 0.0, 1.0), cr = clamp(r, 0.0, 1.0);
  float dl = (l > 0.0 && l < 1.0) ? 1.0 / ew : 0.0;
  float dr = (r > 0.0 && r < 1.0) ? -1.0 / ew : 0.0;
  return vec2(cl * cr, dl * cr + cl * dr);
}
// 사각형 덮임 (값, d/du, d/dv). r = (u0, v0, u1, v1)
vec3 bRect(vec2 p, vec4 r, vec2 ew) {
  vec2 x = bBox(p.x, r.x, r.z, ew.x), y = bBox(p.y, r.y, r.w, ew.y);
  return vec3(x.x * y.x, x.y * y.x, x.x * y.y);
}
// 높이 합성(덧칠): h = (높이, d/du, d/dv)
void bPaintH(inout vec3 h, float val, vec3 c) {
  h = vec3(mix(h.x, val, c.x), (1.0 - c.x) * h.y + (val - h.x) * c.y, (1.0 - c.x) * h.z + (val - h.x) * c.z);
}
// 상자 필터한 펄스열의 덮임: 주기 P, 폭 L, 위상 o, 필터 폭 fw
float bPulseI(float x, float P, float L) { return floor(x / P) * L + clamp(x - floor(x / P) * P, 0.0, L); }
float bPulses(float x, float P, float L, float o, float fw) {
  fw = max(fw, 1e-4);
  return (bPulseI(x - o + fw * 0.5, P, L) - bPulseI(x - o - fw * 0.5, P, L)) / fw;
}

void bldFacade() {
  vec2 p = vBUv;                              // (가로 m, 높이 m) 파사드 왼쪽 아래 기준
  float w = vBA.x, H = vBA.y, floors = vBA.z, nWin = vBA.w;
  float winW = vBB.x;
  uint seed = uint(vBB.y);
  int sw = int(floor(vBB.z + 0.5));
  vec2 dpx = dFdx(p), dpy = dFdy(p);
  vec2 fw = max(abs(dpx) + abs(dpy), vec2(1e-4));
  const float PXM = 1.0 / 28.0;                // 예전 캔버스 1 px(m)
  vec2 ew = max(fw, vec2(PXM));

  // 벽 견본: 건물마다 오프셋
  int st = int(vBB.w + 0.5);
  vec2 S = uBldSwatch[st];
  vec2 off = vec2(bHash(seed, 7u, 1u), bHash(seed, 7u, 2u)) * S;
  vec3 sp = vec3((p + off) / S, float(st));
  vec4 wt = texture(tBldWall, sp);
  vec3 c = bEnc(wt.rgb);                       // 선형으로 걸러진 견본 → sRGB 공간(캔버스처럼 합성)
  vec3 e = vec3(0.0);
  float ro = 0.604;
  // 높이: 줄눈(견본 a). 예전 노멀맵(28 px/m 에서 ±1 px 중앙 차분 × 2.2)과 같은 발자국으로 미분한다.
  // 견본(57 px/m)의 한 단계 거친 밉(바이어스 +1 ≈ 28 px/m)에서 읽어 예전 노멀맵만큼 부드럽게(날카로운 줄눈 반짝임 방지)
  vec2 o = vec2(PXM) / S;
  float hx = texture(tBldWall, sp + vec3(o.x, 0.0, 0.0), 1.0).a - texture(tBldWall, sp - vec3(o.x, 0.0, 0.0), 1.0).a;
  float hy = texture(tBldWall, sp + vec3(0.0, o.y, 0.0), 1.0).a - texture(tBldWall, sp - vec3(0.0, o.y, 0.0), 1.0).a;
  vec3 h = vec3(wt.a, hx / (2.0 * PXM), hy / (2.0 * PXM));    // (높이, dH/du, dH/dv) [1/m]
  vec2 ewH = max(fw, vec2(2.0 * PXM));                         // 높이 경사 띠 = 예전 2 px

  // 층 슬래브 띠(노출 콘크리트): y0 - 0.16 .. y0 + 0.12, y0 = 3.9 + 3f (f = 0..floors)
  float fs = clamp(floor((p.y - 3.9 + 1.5) / 3.0), 0.0, floors);
  float y0 = 3.9 + fs * 3.0;
  float sl = bBox(p.y, y0 - 0.16, y0 + 0.12, ew.y).x;
  c = mix(c, vec3(0.553, 0.541, 0.518), sl);
  vec2 sbh = bBox(p.y, y0 - 0.16, y0 + 0.12, ewH.y);
  bPaintH(h, 0.627, vec3(sbh.x, 0.0, sbh.y));
  // 옥상 난간 갓돌
  float cap = clamp((p.y - (H - 0.22)) / fw.y + 0.5, 0.0, 1.0);
  c = mix(c, vec3(0.467, 0.451, 0.424), cap);
  // 1층 상가 구간
  vec3 gf = bRect(p, vec4(0.25, -1.0, w - 0.25, 3.85), ew);
  c = mix(c, vec3(0.169, 0.169, 0.173), gf.x);
  ro = mix(ro, 0.376, gf.x);
  h.yz *= 1.0 - gf.x;                          // 1층 어두운 판은 매끈하게(광택 면의 줄눈 반짝임 제거)

  // 창: 현재 층 f, 칸 i
  float cw = (w - 0.8) / nWin;
  float fi = floor((p.y - 3.9) / 3.0);
  float ii = clamp(floor((p.x - 0.4) / cw), 0.0, nWin - 1.0);
  float xc = 0.4 + (ii + 0.5) * cw;
  float x0 = xc - winW * 0.5, x1 = xc + winW * 0.5;
  float glc = 0.0;                             // 창 유리 덮임(러프니스 잡티를 유리에서 뺀다)
  if (fi >= 0.0 && fi < floors) {
    float fy = 3.9 + fi * 3.0;
    float wy0 = fy + 0.9, wy1 = fy + 2.35, wh = 1.45;
    uint wk = uint(fi) * 16u + uint(ii);
    // 프레임(알루미늄) 3 px
    vec4 frR = vec4(x0 - 3.0 * PXM, wy0 - 3.0 * PXM, x1 + 3.0 * PXM, wy1 + 3.0 * PXM);
    c = mix(c, vec3(0.655, 0.667, 0.678), bRect(p, frR, ew).x);
    bPaintH(h, 0.784, bRect(p, frR, ewH));
    // 유리
    vec4 glR = vec4(x0, wy0, x1, wy1);
    vec3 gl = bRect(p, glR, ew);
    float gt = clamp((wy1 - p.y) / wh, 0.0, 1.0);                  // 0 위 → 1 아래
    vec3 glass = mix(vec3(0.173, 0.208, 0.251), vec3(0.067, 0.086, 0.110), gt);
    c = mix(c, glass, gl.x);
    bPaintH(h, 0.353, bRect(p, glR, ewH));
    ro = mix(ro, 0.063, gl.x);
    glc = gl.x;
    float lit = step(bHash(seed, wk, 1u), 0.42);
    if (lit > 0.5 && gl.x > 0.0) {                                 // 유리 밖 화소는 결과가 같으므로 해시를 건너뛴다
      bool warm = bHash(seed, wk, 2u) < 0.7;
      float kb = 0.55 + 0.45 * bHash(seed, wk, 3u);
      vec3 base = warm ? vec3(1.0, 0.769, 0.471) : vec3(0.839, 0.925, 1.0);
      vec3 ee = mix(base * kb, base * kb * vec3(0.45, 0.42, 0.40), gt);
      float lx = (p.x - x0) / winW;                                 // 창 안 가로 0..1
      float mode = floor(bHash(seed, wk, 4u) * 3.0);
      if (mode < 0.5) {
        float cov = 0.2 + 0.3 * bHash(seed, wk, 5u);
        float cu = max(bBox(lx, -1.0, cov, fw.x / winW).x, bBox(lx, 1.0 - cov * 0.7, 2.0, fw.x / winW).x);
        ee = mix(ee, vec3(0.157, 0.078, 0.039), 0.65 * cu);
      } else if (mode < 1.5) {
        float bl = bPulses(wy1 - p.y, 4.0 * PXM, 1.6 * PXM, 0.0, fw.y);
        ee *= 1.0 - 0.35 * bl;
      }
      // 형광등 반점
      float stp = bRect(p, vec4(x0 + winW * 0.3, wy1 - 5.0 * PXM, x0 + winW * 0.7, wy1 - 2.0 * PXM), fw).x;
      ee = mix(ee, vec3(1.0), 0.35 * stp);
      // 그림자 실루엣
      if (bHash(seed, wk, 6u) < 0.3) {
        float sx = x0 + (0.1 + 0.6 * bHash(seed, wk, 7u)) * winW;
        float si = bRect(p, vec4(sx, wy0, sx + winW * 0.08, wy0 + wh * 0.55), fw).x;
        ee *= 1.0 - 0.5 * si;
      }
      e = mix(e, ee, gl.x);
    }
    // 방범창(2층)
    if (fi < 0.5 && bHash(seed, wk, 8u) < 0.5) {
      float bars = bPulses(p.x, 12.0 * PXM, 2.0 * PXM, x0 + 9.0 * PXM, fw.x) * bRect(p, vec4(x0 + 9.0 * PXM, wy0, x1, wy1), fw).x;
      c = mix(c, vec3(0.165, 0.169, 0.176), bars);
      e *= 1.0 - bars;
    }
    // 가운데 문틀
    float mu = bRect(p, vec4(xc - 2.0 * PXM, wy0, xc + 2.0 * PXM, wy1), fw).x;
    c = mix(c, vec3(0.608, 0.620, 0.631), mu);
    e *= 1.0 - mu;
    // 창 유리 시트 글자(2층 첫 창): 글자 크기 = min(창 높이 × 0.62, 창 폭 × 1.6 / 글자 수), 창 폭 95% 안으로 눌림
    if (sw >= 0 && fi < 0.5 && ii < 0.5) {
      float fsz = min(wh * 0.62, winW * 1.6 / max(uBldWordT[sw], 1.0));
      float twm = min(fsz * uBldWordA[sw], winW * 0.95);
      float cellH = fsz * 1.33333;
      vec2 q = vec2((p.x - xc) / twm + 0.5, (p.y - (wy0 + wh * 0.5)) / cellH + 0.5);
      if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
        vec4 R = uBldWord[sw];
        float frac = uBldWordA[sw] * 0.1875;                       // 칸 폭 대비 글자 폭
        vec2 sc = vec2((R.z - R.x) * frac / twm, (R.w - R.y) / cellH);
        vec2 au = vec2(mix(R.x, R.z, 0.5 + (q.x - 0.5) * frac), mix(R.y, R.w, q.y));
        float m = textureGrad(tBldSign, au, dpx * sc, dpy * sc).a;
        c = mix(c, vec3(0.847, 0.208, 0.165), m);
        e = mix(e, lit > 0.5 ? vec3(1.0, 0.227, 0.165) : vec3(0.290, 0.035, 0.020), m);
      }
    }
  }
  // 빗물 얼룩: 바로 위 창 아래로 흘러내림
  {
    float fa = ceil((p.y - 3.9 - 0.757) / 3.0);
    float top = 3.9 + fa * 3.0 + 0.9 - 4.0 * PXM;
    if (fa >= 0.0 && fa < floors && top - p.y < 1.8) {          // len < 1.8: 그 아래는 결과가 같다
      uint wk = uint(fa) * 16u + uint(ii);
      float len = 0.6 + 1.2 * bHash(seed, wk, 9u);
      float a = 0.35 * clamp(1.0 - (top - p.y) / len, 0.0, 1.0) * step(p.y, top);
      a *= bBox(p.x, x0 + winW * 0.05, x0 + winW * 0.95, fw.x).x;
      c = mix(c, vec3(0.078, 0.071, 0.059), a);
    }
  }
  // 위에서 흘러내린 얼룩(가로 1/3 m 칸마다 하나)
  {
    float dt = H - p.y;
    if (dt >= 0.2 && dt < 4.0) {                                 // len < 4: 그 밖은 결과가 같다
      float cellW = 1.0 / 3.0;
      float ci = floor(p.x / cellW);
      uint ck = uint(ci + 4096.0);
      float len = 0.5 + 3.5 * bHash(seed, ck, 13u);
      if (dt < len) {
        float sx = (ci + bHash(seed, ck, 11u)) * cellW;
        float swd = (2.0 + 6.0 * bHash(seed, ck, 12u)) * PXM;
        float a = 0.25 * clamp(1.0 - dt / len, 0.0, 1.0);
        a *= bBox(p.x, sx, sx + swd, fw.x).x;
        c = mix(c, vec3(0.059, 0.059, 0.047), a);
      }
    }
  }
  // 바닥 튀김 얼룩
  c = mix(c, vec3(0.039), 0.55 * clamp(1.0 - p.y, 0.0, 1.0));
  // 러프니스 잡티(2 px 칸, 멀면 평균). 매끈한 창 유리에는 넣지 않는다: 격자 칸이 광원 반사 안에서 바둑판으로 보인다
  {
    float fade = clamp(1.0 - (max(fw.x, fw.y) * 14.0 - 0.5), 0.0, 1.0);
    if (fade > 0.0 && glc < 1.0) {                               // 덮임 0 이면 결과가 같다
      vec2 cell = floor(p * 14.0);
      uint cx = uint(cell.x + 8192.0), cy = uint(cell.y + 8192.0);
      if (bHash(seed, cx, cy) <= 0.16) {                         // = step(해시, 0.16)
        float sgn = bHash(seed + 1u, cx, cy) < 0.5 ? 0.0 : 1.0;
        ro = mix(ro, sgn, 0.125 * fade * (1.0 - glc));
      }
    }
  }
  bAlbedo = bLin(c);
  bEmis = bLin(e) * 1.5 * clamp(uCityLights, 0.0, 1.0);
  bRough = ro * 0.75;
  bMetal = 0.0;
  // 예전 노멀맵과 같은 세기: three 의 도함수 TBN(getTangentFrame)은 두 UV 축을 긴 쪽 길이로 함께 정규화한다.
  // 예전 파사드는 UV 0..1 = w × H m 라 짧은 축(보통 세로 v) 기울기가 min(w, H) / H 배로 약했다
  // → 창틀 윗변·슬래브 띠·가로 줄눈이 은은했다. 이 배율이 없으면 해에 창틀 윗변이 점선처럼 반짝인다.
  const float K = 0.157;
  float km = min(w, H);
  bNTS = normalize(vec3(-K * h.y * (km / w), -K * h.z * (km / H), 1.0));
}

// 간판 발광 배율: 낮/밤(min) + 깜빡임(시드 > 0)
float bSignK(float base, float mn, float seed) {
  float k = clamp(uCityLights, 0.0, 1.0);
  float f = mn + (1.0 - mn) * k;
  if (seed > 0.0) {
    float n = sin(uBldTime * 23.0 + seed * 13.0) * sin(uBldTime * 7.3 + seed * 7.0);
    if (n > 0.82) f *= 0.08;
  }
  return base * f;
}

void bldEval() {
  bNTS = vec3(0.0, 0.0, 1.0); bEmis = vec3(0.0); bMetal = 0.0; bRough = 0.7;
  int mode = int(vBMode + 0.5);
  if (mode == 0) {
    bldFacade();
  } else if (mode == 1) {
    // 측벽: 견본(sRGB) 반복, 칠 0.72
    vec2 S = vec2(5.0, 5.0);
    bAlbedo = texture(tBldSide, vec3(vBUv / S + vBA.yz, vBA.x)).rgb;
    bRough = 0.72;
  } else if (mode == 2) {
    bAlbedo = vBA.rgb; bRough = vBA.a; bMetal = vBB.x;
    bEmis = vBB.yzw * clamp(uCityLights, 0.0, 1.0);
  } else if (mode == 3) {
    vec3 t = texture(tBldSign, vBUv).rgb;
    bAlbedo = t; bRough = 0.3;
    bEmis = t * bSignK(vBA.x, vBA.y, vBA.z);
  } else {
    // 셔터: 견본 레이어 6, 높이 → 법선(세기 3, 설계 256 px 기준)
    vec3 sp = vec3(vBUv, 6.0);
    vec4 t = texture(tBldWall, sp);
    bAlbedo = t.rgb;
    float d = 1.0 / 256.0;
    float hx = texture(tBldWall, sp + vec3(d, 0.0, 0.0)).a - texture(tBldWall, sp - vec3(d, 0.0, 0.0)).a;
    float hy = texture(tBldWall, sp + vec3(0.0, d, 0.0)).a - texture(tBldWall, sp - vec3(0.0, d, 0.0)).a;
    bNTS = normalize(vec3(-3.0 * hx, -3.0 * hy, 1.0));
    bRough = 0.45; bMetal = 0.7;
  }
}
`;

// 표준 재질 조각 교체
export const SHELL_FRAG_MAP = /* glsl */`
bldEval();
diffuseColor.rgb = bAlbedo;
`;
export const SHELL_FRAG_ROUGH = /* glsl */`
float roughnessFactor = bRough;
`;
export const SHELL_FRAG_METAL = /* glsl */`
float metalnessFactor = bMetal;
`;
// 세로면(파사드·셔터): 접선 = 위쪽 × 법선, 종접선 = 위쪽(시점 공간)
export const SHELL_FRAG_NORMAL = /* glsl */`
if (bNTS.z < 0.9999) {
  vec3 bUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 bT = cross(bUp, normal);
  float bl = length(bT);
  if (bl > 0.2) {
    bT /= bl;
    vec3 bB = cross(normal, bT);
    normal = normalize(bT * bNTS.x + bB * bNTS.y + normal * bNTS.z);
  }
}
`;
export const SHELL_FRAG_EMISSIVE = /* glsl */`
totalEmissiveRadiance = bEmis;
`;

// ---------------------------------------------------------------------------------------------
// 유리 실내(병합판). 예전 makeInterior 셰이더와 같은 식, 유니폼 → 정점 속성.
// ---------------------------------------------------------------------------------------------
export const GLASS_VS = /* glsl */`
  attribute vec4 aRoomC;   // 유리 중심(월드) xyz, w = 건물 회전 ry
  attribute vec4 aRoomS;   // 폭, 높이, 깊이, 중간층 깊이
  attribute vec4 aRoomL;   // 조명색 rgb(선형), 밝기
  attribute float aRoomI;  // 상호 번호
  varying vec3 vP; varying vec3 vD; varying vec2 vUv; varying vec3 vWorldPos;
  flat varying vec4 vS; flat varying vec4 vL; flat varying float vI;
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float c = cos(aRoomC.w), s = sin(aRoomC.w);
    vec3 R = vec3(c, 0.0, -s), N = vec3(s, 0.0, c);
    vec3 rel = wp.xyz - aRoomC.xyz;
    vP = vec3(dot(rel, R), rel.y, dot(rel, N));
    vec3 cr = cameraPosition - aRoomC.xyz;
    vec3 camL = vec3(dot(cr, R), cr.y, dot(cr, N));
    vD = vP - camL;
    vUv = vec2(vP.x / aRoomS.x + 0.5, vP.y / aRoomS.y + 0.5);
    vWorldPos = wp.xyz;
    vS = aRoomS; vL = aRoomL; vI = aRoomI;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
export const GLASS_FS = /* glsl */`
  #include <bpFogPars>
  uniform highp sampler2DArray tInt;       // 상호 k: 3k 뒷벽, 3k+1 중간층(알파), 3k+2 유리 시트지(알파)
  varying vec3 vP; varying vec3 vD; varying vec2 vUv; varying vec3 vWorldPos;
  flat varying vec4 vS; flat varying vec4 vL; flat varying float vI;
  float ih(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  void main(){
    vec2 uSize = vS.xy; float uDepth = vS.z; float uMidZ = vS.w; vec3 uLight = vL.rgb; float uBright = vL.a;
    float L0 = floor(vI + 0.5) * 3.0;
    vec3 d = normalize(vD); vec3 p = vP;
    vec2 hs = uSize * 0.5;
    float tx = ((d.x > 0.0 ? hs.x : -hs.x) - p.x) / d.x;
    float ty = ((d.y > 0.0 ? hs.y : -hs.y) - p.y) / d.y;
    float tz = (-uDepth - p.z) / min(d.z, -1e-4);
    float t = min(min(tx, ty), tz);
    vec3 h = p + d * t;
    float depthK = clamp(-h.z / uDepth, 0.0, 1.0);
    vec3 col;
    if (t == tz) {
      col = texture(tInt, vec3(h.x / uSize.x + 0.5, h.y / uSize.y + 0.5, L0)).rgb;
    } else if (t == ty && d.y < 0.0) {
      vec2 g = floor(h.xz * 2.2);
      float chk = mod(g.x + g.y, 2.0);
      col = mix(vec3(0.62, 0.6, 0.56), vec3(0.5, 0.48, 0.45), chk) * mix(0.9, 1.0, ih(g));
      float strip = smoothstep(0.1, 0.0, abs(fract(-h.z * 0.75) - 0.5)) * smoothstep(hs.x * 0.6, hs.x * 0.3, abs(h.x));
      col += vec3(1.0) * strip * 0.6;
    } else if (t == ty) {
      col = vec3(0.32);
      float panel = step(abs(fract(-h.z * 0.75) - 0.5), 0.11) * step(abs(h.x), hs.x * 0.55);
      col += vec3(5.0) * panel;
    } else {
      col = texture(tInt, vec3(fract(-h.z / uDepth * 0.7 + (d.x > 0.0 ? 0.3 : 0.0)), h.y / uSize.y + 0.5, L0)).rgb * 0.78;
    }
    float tm = (-uMidZ - p.z) / min(d.z, -1e-4);
    if (tm < t) {
      vec3 hm = p + d * tm;
      vec2 mu = vec2(hm.x / uSize.x + 0.5, hm.y / uSize.y + 0.5);
      vec4 m = texture(tInt, vec3(mu, L0 + 1.0));
      if (m.a > 0.5 && mu.x > 0.0 && mu.x < 1.0) { col = m.rgb; depthK = uMidZ / uDepth; }
    }
    float occl = smoothstep(0.0, 0.6, hs.x - abs(h.x)) * 0.35 + 0.65;
    occl *= mix(1.0, 0.72, depthK) * mix(0.75, 1.05, clamp((h.y + hs.y) / uSize.y, 0.0, 1.0));
    col *= uLight * uBright * occl;
    float F = 0.04 + 0.96 * pow(1.0 - abs(d.z), 5.0);
    vec3 refl = vec3(0.018, 0.02, 0.026) + vec3(0.06, 0.04, 0.025) * smoothstep(0.3, 0.9, vUv.y);
    col = mix(col, refl, F);
    float smudge = ih(floor(vUv * vec2(60.0, 30.0)));
    col *= 0.93 + 0.07 * smudge;
    vec4 gd = texture(tInt, vec3(vUv, L0 + 2.0));
    col = mix(col, gd.rgb * uLight * 0.9, gd.a * 0.85);
    gl_FragColor = vec4(bpApplyFog(col, vWorldPos), 1.0);
  }`;
