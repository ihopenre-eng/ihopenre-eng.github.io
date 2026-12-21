# 별포 BYEOLPO — 마스터 빌드 프롬프트 v1.1

> 브라우저(PC·모바일)에서 설치 없이 실행되는 오리지널 3D 오픈월드 액션 게임 **「별포 BYEOLPO」**를 처음부터 끝까지 만들기 위한 단일 진실 원천(SSOT)이자, 모든 빌드 에이전트에게 주어지는 프롬프트.
> 프로젝트 루트: `/home/user/ihopenre-eng.github.io/byeolpo/` (이하 `byeolpo/`). 배포: GitHub Pages 정적 호스팅(빌드 단계 없음).

---

## 0. 문서 사용법

- 너는 이 프로젝트의 빌드 에이전트다. 어느 작업 패키지(WP)를 맡는지는 별도 지시로 받는다.
- **Part I (§1–§8)**: 전원 필독. **Part II (§9)**: 자기 WP 전체 + 자기가 호출하는 다른 WP의 "공개 API". **Part III (§10–§12)**: 게임플레이·UI·콘텐츠 담당 필독.
- **Part IV (§13) 계약 보강 v1.1**: 전원 필독. 스펙 리뷰에서 확정된 정정 사항이며 **Part I–III과 충돌하면 §13이 우선**한다. 자기 WP 절을 읽은 뒤 반드시 §13에서 자기 시스템 이름을 검색해 겹치는 규칙을 확인한다.
- §7·§9의 API 계약은 병렬 작업의 접착제다. **임의로 바꾸지 않는다.** 부족하면 자기 모듈 쪽에서 *확장*하고, 최종 보고의 `contractNotes`에 적는다.
- 코드가 문서와 다르면: `src/core/**`, `src/_stubs/**`의 JSDoc이 문서보다 우선한다(코드가 진실). 그 외에는 이 문서가 우선.
- 기억에 의존하지 말 것: three.js r187, Rapier 0.21의 API는 `vendor/` 소스와 `vendor/rapier/types/*.d.ts`를 **직접 열어 확인**한다.

---

## 1. 미션과 비협상 원칙

### 1.1 목표
3인칭 오픈월드 범죄 액션 샌드박스. 살아있는 도시를 걷고, 차를 몰고, 사건에 휘말리고, 쫓기고, 미션을 수행한다. 장르 문법은 공유하되 **완전한 오리지널 IP**다.

### 1.2 독창성 (필수)
- 기존 게임의 이름·로고·캐릭터·지도·미션·대사·음악·UI 룩을 쓰지 않는다. "○○처럼"을 목표로 삼지 않고 이 문서의 아트 디렉션만 따른다.
- 실존 브랜드(자동차·상점·기업·방송), 실존 인물, 실존 랜드마크의 복제 금지. 모든 고유명사는 §2 설정집에서 가져오거나 같은 결로 새로 짓는다.
- 외부 에셋 다운로드 금지(모델·텍스처·음원·폰트). 예외: 이미 `vendor/`와 `assets/fonts/`에 들어 있는 오픈 라이선스 파일. 모든 모델·텍스처·사운드·음악은 **코드로 직접 만든다**.
- 장르 관습(미니맵, 수배 단계, 무기 휠 등)은 써도 되지만 시각 디자인은 §10.9의 자체 디자인 언어로 한다.

### 1.3 품질 기준
- 목표는 "브라우저 WebGL2에서 가능한 최상급 리얼리즘"이다. 포토리얼을 가장하지 말고 **조명·대기·재질·디테일 밀도·움직임**으로 승부한다(§3).
- 프로토타입 품질 금지. 플레이스홀더(단색 박스, 캡슐 인간)는 스텁에만 허용된다.
- 60초 플레이 테스트에서 콘솔 에러 0, 프레임 스파이크(>50 ms) 최소화.

### 1.4 정직성
- 검증하지 않은 것을 "됐다"고 보고하지 않는다. 못 한 것, 타협한 것, 알려진 버그는 보고에 그대로 적는다.
- 스크린샷을 **직접 열어 보고**(Read 도구로 PNG 확인) 판단한다. "렌더링될 것이다"는 검증이 아니다.

### 1.5 범위 통제
각 WP 사양은 P0(필수) → P1(권장) → P2(스트레치) 순서다. P0를 완전히 끝내고 검증한 뒤 P1로 간다. 미완성 P1 여러 개보다 완성된 P0가 낫다.

---

## 2. 설정집 (오리지널 세계관)

### 2.1 작품
- 제목: **별포 (BYEOLPO)** · 태그라인: "밤이 내리면, 항구가 깨어난다."
- 무대: **별포시** — 한국 남해안의 가상 항구 대도시(인구 180만). 계절은 늦봄(벚꽃 끝물 + 신록), 위도 35°N.
- 톤: 현실적인 범죄 스릴러. 과장된 풍자보다 생활감. 폭력 묘사는 절제(고어 없음).
- 통화: 원(₩). 운전: 우측통행(좌핸들).

### 2.2 지구(District)
| id | 이름(ko / en) | 성격 |
|---|---|---|
| `jungang` | 중앙동 / Jungang | CBD. 유리 커튼월 고층(80–280 m), 넓은 대로, 광장, 별포타워(312 m) |
| `yetgol` | 옛골 / Yetgol | 구도심. 2–6층 상가주택, 좁은 길·골목, 간판 숲, 전봇대와 전선, 초록 방수 옥상, 야시장 |
| `saebyeok` | 새벽항 / Saebyeok Port | 컨테이너 야드, 갠트리 크레인, 창고, 새벽어시장, 여객터미널, 테트라포드 방파제, 쌍둥이 등대 |
| `eunmorae` | 은모래 / Eunmorae | 해변, 보드워크, 해변 호텔·콘도 스트립, 카페 |
| `gaon` | 가온 신시가지 / Gaon | 아파트 단지(판상형 20–35층, 동 번호 도색), 학교, 공원, 쇼핑몰 |
| `musoe` | 무쇠 공단 / Musoe | 공장, 물류센터, 발전소 굴뚝, 화물 야적장 |
| `daloreum` | 달오름 언덕 / Daloreum | 북동쪽 언덕 마을(P2: 경사 도로). v1에서는 원경 배경 |
| `byeolseom` | 별섬 / Byeolseom | 만 어귀의 작은 섬. 리조트, 마리나, 대관람차 "별바퀴", 전망 등대 |
- **미리내천**: 북쪽에서 만으로 흐르는 도심 하천(도로면보다 낮은 호안, 산책로, 벚나무 길).
- **별포대교**: 만 어귀를 가로지르는 사장교(해안순환로가 지남). 야간 케이블 조명이 도시의 상징.
- **해안순환로**: 자동차전용도로(편도 3차로).

### 2.3 가상 브랜드 (간판·차량·UI에 사용)
한별그룹(한별물류·한별건설·한별은행), 미르모터스(자동차), 나래오일(주유소), 모아24(편의점), 온새미로 커피, 새참분식, 두루치킨, 누리텔(통신), 가온전자, 바로약국, 별포일보, BPBC(방송), 새벽수산, 달오름 호텔, 은모래 리조트, 클럽 야광, PC방 접속, 찜질방 한증, 노래방 메아리, 별빛카센터. 필요하면 같은 결(순우리말·중립적 조어)로 추가한다. 실존 상표와 겹치면 안 된다.

### 2.4 인물 (전원 오리지널)
- **차도윤**(27, 주인공): 전직 배달 라이더. 동생 수술비 빚 때문에 운전 일을 맡는다. 외형 고정: 짧은 검은 머리, 올리브색 봄버 재킷(가슴에 작은 별 패치), 진청 데님, 흰 스니커즈.
- **서미란 "서 사장"**(48): 별빛카센터 주인, 전직 레이서, 일감 중개인.
- **곽태식 경위**(52): 항만경찰대. 선과 악 사이.
- **오지오 "지오"**(24): 해커·드론 조종사. PC방 접속에 산다.
- **백성호 "백사장"**(55): 새벽어시장 번영회장이자 밀수 조직 '백사파' 두목.
- **한서연 상무**(39): 한별물류 임원. 최종 배후.
- 경찰: **별포경찰(BPPD)** — 흰색 차체에 남색/청록 셰브론 자체 도색.

### 2.5 차량 라인업 (가상 차명, §9.F0 블루프린트 표 참조)
봄(경차), 가람(세단; 택시·순찰차 파생), 나래 GT(스포츠 쿠페), 화랑(슈퍼카), 태백(SUV), 두레 1T(캡오버 1톤 트럭), 마디(밴), 시내버스, 소리 125(스쿠터).

### 2.6 라디오 방송국 (전부 코드로 생성하는 오리지널 음악)
BP 시티 FM(시티팝/펑크), 항구 라운지(로파이/재즈합), 야광 클럽 라디오(하우스/테크노), 새벽 앰비언트, 뽕 드라이브(일렉트로 트로트).

---

## 3. 아트 디렉션 & 리얼리즘 규칙

### 3.1 시그니처 룩
"한국 항구 도시의 생활감 + 영화적 광원". 야자수·파스텔 네온의 열대 휴양지 룩이 **아니다**. 대신:
- 간판이 빽빽한 상가, 전봇대와 전선, 초록 방수 옥상, 판상형 아파트 단지, 횡단보도와 노란 점자블록, 가로형 신호등, 주황 포장마차, 테트라포드, 벚나무 가로수.
- 색: 낮에는 채도 낮은 콘크리트·타일·유리, 밤에는 나트륨등의 호박색 + LED 간판의 청록/적색 + 젖은 아스팔트의 반사.
- 팔레트(UI 포함): 남색 `#0B1220`, 청록 `#19C3B1`, 호박 `#FFB547`, 산호 `#FF5A4F`, 미색 `#F2F0EA`.

### 3.2 룩 타깃 6장면 (비주얼 검수 기준)
1. **정오 중앙동**: 또렷한 그림자와 부드러운 반그늘, 하늘을 비추는 유리 타워, 틈새 AO.
2. **골든아워 은모래**: 긴 그림자, 따뜻한 림 라이트, 대기 헤이즈, 수면 글리터, 역광 벚꽃.
3. **비 오는 밤 옛골**: 젖은 노면의 간판 반사, 가로등에 비친 빗줄기, 헤드라이트 콘, 창문 불빛.
4. **안개 낀 새벽 새벽항**: 안개 속으로 사라지는 크레인 실루엣, 나트륨등 헤일로, 청록 앰비언트.
5. **흐린 오후 가온 아파트**: 드라마 없는 확산광에서도 재질이 사실적으로 보일 것.
6. **야간 별포대교 고속 주행**: 속도감, 라이트 스트릭, 케이블 조명.

### 3.3 렌더링 규칙 (전 WP 공통)
- 선형 워크플로: 색 텍스처는 sRGB, 데이터 텍스처는 Linear. HDR(HalfFloat) 렌더 타깃, 톤매핑은 최종 패스에서 1회.
- 알베도는 0.04–0.85 범위. 순백·순흑 금지. 러프니스에는 반드시 변주(그런지/마모)를 넣는다.
- 모든 표면에 노멀 디테일. 타일링이 보이면 실패 — 매크로 변주(대형 노이즈 오버레이)나 스토캐스틱 타일링으로 깬다.
- 발광은 HDR 강도로: 창문 2–8, 간판 4–20, 가로등 헤드 20–60, 헤드라이트 60+. 블룸 임계값은 1.0 이상(HDR 기준).
- 접지감: 모델에 버텍스 AO 베이크, 바닥 접촉부 어둡게, 화면공간 AO(고사양).
- 대기 원근: 안개 색은 지평선 하늘색과 일치, 태양 방향으로 산란 글로우.
- 광원 수 고정(§6.7). 그림자는 캐스케이드, 바이어스 튜닝으로 피터패닝/아크네 제거.
- 에일리어싱: 얇은 지오메트리·창문 격자·차선은 거리 기반 페이드/분석적 AA(`fwidth`)로 모아레 제거. 도로 텍스처는 이방성 필터 필수.
- 모션: 정적인 화면은 죽은 화면이다. 바람(나무·전선·현수막), 깜빡이는 간판, 교통, 보행자, 구름, 물결.

### 3.4 현실적 상한 (스스로를 속이지 말 것)
인물 얼굴·피부·의복 시뮬레이션은 AAA 수준이 불가능하다. 인물은 "중거리에서 자연스러운 실루엣과 움직임"을 목표로 하고, 리얼리즘의 주력은 **도시·차량·조명·날씨**에 둔다.

---

## 4. 플랫폼·품질 티어·성능 예산

- PC: Chrome/Edge/Firefox/Safari 최신, 키보드+마우스, 게임패드.
- 모바일: iOS Safari 16+/Android Chrome, 가로 모드, 터치. WebGL2 필수.
- 입력 장치는 런타임에 자동 전환(마지막으로 쓴 장치 기준).

### 4.1 품질 티어 (`ctx.quality`, `src/core/quality.js`가 정확히 이 값으로 구현)
| 필드 | low | medium | high | ultra |
|---|---|---|---|---|
| `renderScale` (최대) | 0.7 | 0.85 | 1.0 | 1.0 |
| `dprCap` | 1.0 | 1.5 | 1.5 | 2.0 |
| `dynamicRes` | true | true | true | false |
| `targetFps` | 30 | 45 | 60 | 60 |
| `msaa` | 0 | 0 | 4 | 4 |
| `aa` | fxaa | fxaa | smaa | smaa |
| `shadowCascades` | 1 | 2 | 3 | 4 |
| `shadowMapSize` | 1024 | 1536 | 2048 | 2048 |
| `shadowDistance` (m) | 70 | 130 | 220 | 320 |
| `ao` (0 끔/1 저/2 고) | 0 | 0 | 1 | 2 |
| `bloom` (0/1 라이트/2 풀) | 1 | 1 | 2 | 2 |
| `dof` | false | false | false | true |
| `motionBlur` | false | false | true | true |
| `envMapSize` | 64 | 128 | 256 | 256 |
| `envUpdateSec` | 8 | 4 | 2 | 1 |
| `anisotropy` | 2 | 4 | 8 | 16 |
| `tileNear` (m, 레벨0 반경) | 160 | 220 | 300 | 380 |
| `tileMid` (m, 레벨1 반경) | 420 | 650 | 900 | 1200 |
| `interiorMapping` | false | true | true | true |
| `maxPointLights` | 0 | 2 | 6 | 10 |
| `maxSpotLights` | 1 | 2 | 2 | 4 |
| `traffic` (활성 AI 차량) | 8 | 12 | 20 | 28 |
| `parked` (밀도 배율) | 0.3 | 0.5 | 0.8 | 1.0 |
| `peds` | 8 | 14 | 26 | 40 |
| `particles` (배율) | 0.4 | 0.6 | 1.0 | 1.5 |
| `rainDrops` | 1500 | 3000 | 8000 | 14000 |
| `clouds` | 2d | 2d | vol | vol |
| `wetReflections` | streak | streak | streak | planar |
| `vegetation` (배율) | 0.4 | 0.6 | 1.0 | 1.2 |
| `textureScale` | 0.5 | 0.75 | 1.0 | 1.0 |
| `skinnedLodDist` (m) | 12 | 18 | 30 | 45 |
| `dynamicPropsMax` | 20 | 40 | 80 | 120 |

- 자동 감지: 터치+모바일 UA → low/medium, 데스크톱 → 짧은 벤치마크로 medium/high/ultra. 사용자가 설정에서 덮어쓴다.
- 동적 해상도: 프레임 타임 EMA로 `renderScale`을 [0.5×, 1×] 범위에서 조정(0.5초에 한 번 이하).

### 4.2 예산 (티어별 상한)
| | low | medium | high | ultra |
|---|---|---|---|---|
| 드로우콜 | 150 | 250 | 450 | 700 |
| 삼각형 | 350k | 700k | 1.8M | 3.5M |
| 프레임당 스케줄러 예산(ms) | 3 | 3 | 4 | 5 |
| 초기 로딩(목표) | 20 s | 15 s | 10 s | 10 s |
- 핫패스(매 프레임/매 스텝)에서 **할당 금지**: 임시 벡터 재사용, 객체 풀.
- 전송량 목표: 모델 GLB 합계 ≤ 6 MB, 폰트 ≤ 0.6 MB.

---

## 5. 기술 스택·디렉터리·소유권

### 5.1 스택 (고정)
- **three.js r187** (`vendor/three/`, WebGLRenderer + EffectComposer). WebGPU/TSL 사용 금지(검증 환경이 WebGL2 전용).
- **Rapier 0.21** (`vendor/rapier/rapier.mjs`, wasm 내장 compat 빌드). 타입: `vendor/rapier/types/`.
- 네이티브 ES 모듈 + import map. **번들러·트랜스파일러·TypeScript 없음.** ES2022 JS + JSDoc.
- import map(`index.html`): `three` → `./vendor/three/build/three.module.js`, `three/addons/` → `./vendor/three/examples/jsm/`, `rapier` → `./vendor/rapier/rapier.mjs`.
- 런타임 의존성 추가 금지. 도구(`tools/`)용 npm 패키지는 `tools/package.json`에만.

### 5.2 디렉터리
```
byeolpo/
  index.html  package.json  manifest.webmanifest  GAME_PROMPT.md
  css/        boot.css fonts.css hud.css menu.css touch.css
  assets/     fonts/  icons/  models/{vehicles,characters,props}/  textures/
  vendor/     three/  rapier/
  src/
    boot.js  main.js  manifest.js
    core/     config settings quality events input mathx rng scheduler physics uniforms
              materials texgen assets i18n save debug shaderlib
    _stubs/   <system>.js            ← 모든 시스템의 영구 스텁(API 완비, 최소 동작)
    render/   (WP-A)   env/ (WP-B)   fx/ (WP-V)   city/ (WP-C)
    world/    world.js tiles.js (코어) · ground/ (D1) · terrain/ props/ (D2) · propArt/ (P)
    buildings/ (E)   landmarks/ (E2)
    vehicles/ blueprints.js (코어) · art/ (F1) · vehicles.js vehicle.js dynamics.js tuning.js (F2)
    characters/ art/ (G1) · characters.js character.js animator.js ik.js (G2)
    ai/       traffic driver parked (H1) · peds pedBrain (H2) · police wanted combatant (H3)
    game/     player/ weapons/ (I) · camera/ (J) · missions/ story/ (M1) · economy/ activities/ (M2)
    ui/       hud menu touch (K) · minimap/ (K2)
    audio/    (L)
  tools/      serve.mjs shot.mjs smoke.mjs sheet.mjs build-models.mjs register.mjs modelgen/{vehicles,characters,props}/
  dev/        viewer.html 및 WP별 하네스 페이지
  tests/      *.test.mjs (node --test)
  docs/       생성 문서 (CITYDATA.md 등)
```

### 5.3 소유권 규칙
- **자기 WP의 소유 파일만 만들고 고친다.** 남의 파일은 읽기 전용. `src/core/**`, `src/_stubs/**`, `src/boot.js`, `src/main.js`, `src/manifest.js`, `index.html`, `src/vehicles/blueprints.js`는 코어(S1) 소유로, 다른 WP는 절대 수정하지 않는다.
- 코어에 버그·부족이 있으면 고치지 말고 보고의 `coreRequests`에 적는다(재현 방법 포함). 급하면 자기 모듈 안에서 우회한다.
- 자기 파일은 **언제나 문법적으로 유효한 상태**로 둔다(남이 import한다). 쓰고 나서 `node --check <file>`.
- git 커밋·푸시·브랜치 조작 금지(오케스트레이터가 한다). `git stash`, `git checkout --`, `git reset` 금지.
- 스크린샷·임시 파일은 저장소가 아니라 `/tmp/claude-0/s/927964495138/scratchpad/shots/<wp>/`에.

---

## 6. 런타임 아키텍처

### 6.1 좌표·단위
- 오른손 좌표계, **Y 위**. `+X` = 동, `+Z` = 남, 북 = `−Z`. 지도는 북쪽이 위.
- 단위: m, s, kg, rad. 속도는 내부 m/s, 표시만 km/h.
- 엔티티 로컬 전방 = **+Z**, 위 = +Y, 따라서 **+X가 왼쪽**. heading θ(Y축 회전)일 때 전방 = `(sin θ, 0, cos θ)`. θ 증가 = 좌회전(위에서 볼 때 반시계).
- 조향 입력 `steer ∈ [−1, 1]`, **+1 = 우회전**(heading 감소). 헬퍼: `mathx.headingToDir`, `mathx.dirToHeading(x, z) = atan2(x, z)`.
- 도시 지면 기준 높이: 차도 상면 y = 0, 보도 +0.15, 해수면 −1.6.

### 6.2 컨텍스트 `ctx`
```ts
ctx = {
  THREE, RAPIER, canvas,
  renderer, scene, camera,          // gfx.init이 생성 (PerspectiveCamera)
  config, settings, quality,        // 정적 상수 / 사용자 설정 / 해석된 티어 값(§4.1)
  events, input, physics, scheduler, uniforms, materials, texgen, assets, i18n, save, debug,
  mathx, rng, shaderlib,
  time: { real, sim, dt, realDt, fixedDt /* 1/60 */, frame, scale },   // dt·realDt 의미는 §13.3
  mode, setMode(mode),              // 'boot'|'menu'|'playing'|'paused'|'cutscene'|'photo'|'dead'
  sys: { /* 이름 → 시스템 인스턴스 (§6.3) */ },
}
```
시스템 접근은 항상 `ctx.sys.<name>`. 다른 시스템을 init에서 캐시해도 되지만, **호출은 런타임(첫 프레임 이후)**에만 한다. init 중 허용되는 타 시스템 호출: `world.registerLayer`, `materials.*`, `i18n.add`, `save.registerProvider`, `peds.registerBehavior`, `missions.register`.

### 6.3 시스템 모듈 형식
```js
// src/<dir>/<file>.js
export default function create(ctx) {
  return {
    name: 'vehicles',
    async init() {},            // 리소스 준비. 매니페스트 순서 보장
    start() {},                 // 월드 준비 후 첫 'playing'/'menu' 진입 직전 1회
    fixedUpdate(dt) {},         // 물리 스텝 전 (dt = 1/60)
    postPhysics(dt) {},         // 물리 스텝 직후
    update(dt) {},              // 프레임당 1회
    lateUpdate(dt) {},          // 카메라 확정 후
    onResize(w, h, dpr) {}, onQuality(q) {}, onMode(mode, prev) {},
    dispose() {},
    /* ...공개 API... */
  };
}
```
필요한 훅만 구현한다.

**시스템 목록 / init 순서** (`src/manifest.js`):
`gfx, audio, env, fx, propArt, vehicleArt, characterArt, city, world, ground, terrain, props, buildings, landmarks, vehicles, characters, traffic, peds, police, player, weapons, camera, economy, missions, activities, hud, minimap, menu, touch, radio, flow`
각 시스템의 엔트리 파일 경로는 **§13.1 표가 유일한 기준**이다(경로가 다르면 조용히 스텁으로 폴백된다). `flow`(§13.13)는 `update` 순서에서도 맨 끝.

**단계별 호출 순서**
- `fixedUpdate`: player → traffic → peds → police → weapons → vehicles → characters → missions → activities → fx
- `postPhysics`: vehicles → characters → weapons → police → missions
- `update`: env, city, world, ground, terrain, props, buildings, landmarks, vehicles, characters, traffic, peds, police, player, weapons, missions, activities, economy, fx, audio, radio, hud, minimap, menu, touch
- `lateUpdate`: camera → env → world → props → buildings → vehicles → characters → fx → audio → hud → minimap → gfx

**스텁 폴백**: 매니페스트 항목은 `{ name, path, stub }`. 로더는 `path`를 동적 import하고, 실패(파일 없음·문법 오류·init 예외)하면 `src/_stubs/<name>.js`로 대체한 뒤 `__bp.fallbacks`에 기록한다. URL `?only=a,b,c`는 나열한 시스템만 실제 모듈로, 나머지는 스텁으로 로드한다. `?stub=x,y`는 그 반대.
→ **다른 WP가 미완성이어도 자기 시스템을 실제 게임 루프에서 테스트할 수 있다.**

**오류 격리**: 각 훅 호출은 try/catch로 감싼다. 같은 시스템·같은 훅이 연속 3회 예외를 던지면 그 훅을 끄고 `__bp.errors`에 기록한다. 게임 전체가 죽으면 안 된다.

### 6.4 게임 루프 (`src/main.js`)
```
frame(now):
  realDt = clamp(now − last, 0, 0.1)
  input.update()
  if (모드가 시뮬레이션 대상):                 // playing, cutscene, dead, menu(배경)
    acc += realDt × time.scale
    while (acc ≥ 1/60 && steps < 4): fixedUpdate → physics.step → postPhysics; acc −= 1/60
    (4스텝 초과분은 버린다)
  update(time.dt) → lateUpdate(time.dt) → gfx.render()      // time.dt / time.realDt 의미는 §13.3
```
- 물리 보간: `physics.track(body)`로 등록한 바디는 이전/현재 포즈를 보관한다. 렌더용 변환은 `physics.interpolated(body, outPos, outQuat)`.
- `paused`/`photo`: 시뮬레이션 정지(UI·카메라·렌더만).
- 테스트 모드(`?test=1`): 벽시계 무시, 렌더 프레임당 정확히 1 스텝. `__bp.step(sec)`은 렌더 없이 진행하며 **Promise를 반환**한다(§13.4).

### 6.5 이벤트 (`ctx.events`: `on(type, fn) → off`, `once`, `emit(type, payload)` 동기)
네임스페이스는 콜론. 페이로드 객체는 재사용될 수 있으니 보관하려면 복사.
| 이벤트 | 페이로드 |
|---|---|
| `mode:changed` | `{mode, prev}` |
| `boot:progress` | `{phase, fraction, label}` |
| `settings:changed` | `{path, value}` |
| `quality:changed` | `{quality}` |
| `input:device` | `{device}` |
| `env:hour` / `env:weather` / `env:lightning` | `{hour}` / `{type, prev}` / `{position, distance}` |
| `world:tileBuilt` / `world:tileDisposed` | `{tile, level}` |
| `district:entered` | `{district}` |
| `vehicle:spawned` / `vehicle:destroyed` | `{vehicle}` |
| `vehicle:collision` | `{vehicle, other, otherType, impulse, point, normal}` |
| `character:damaged` / `character:died` | `{character, amount, source, kind}` |
| `player:enterVehicle` / `player:exitVehicle` | `{vehicle, seat}` |
| `player:damaged` / `player:died` / `player:busted` / `player:respawn` | `{amount, source}` / `{cause}` / `{}` / `{position}` |
| `crime` | `{type, position, severity, victim?, witnessed?}` |
| `wanted:changed` | `{level, prev}` |
| `weapon:fired` / `weapon:hit` | `{shooter, weaponId, position, dir}` / `{shooter, target, point, normal, surface, damage}` |
| `fx:explosion` | `{position, radius, damage, owner}` |
| `money:changed` | `{money, delta, reason}` |
| `mission:available` / `mission:started` / `mission:objective` / `mission:passed` / `mission:failed` | `{id, ...}` |
| `i18n:changed` | `{lang}` |
`crime.type`: `shotFired | assault | murder | carjack | vehicleTheft | hitAndRun | copAssault | copMurder | propertyDamage | reckless`.

### 6.6 입력 (`ctx.input`)
추상 액션 기반. 장치: `'kbm' | 'gamepad' | 'touch'`. 컨텍스트: `'foot' | 'vehicle' | 'menu' | 'map' | 'photo'`(player/menu가 `input.setContext`).
```ts
input.axis(name): number          // 'moveX','moveY','steer','throttle','brake' (−1..1 또는 0..1)
input.down(name): boolean         // 누르고 있는 중
input.pressed(name): boolean      // 이번 프레임에 눌림
input.released(name): boolean
input.look: {x, y}                // 이번 프레임 시점 이동량(rad 스케일 적용 전 px/스틱 값, 감도 반영)
input.setVirtual(name, value)     // 터치 UI·테스트가 주입
input.addLook(dx, dy)
input.device, input.context, input.setContext(c)
input.requestPointerLock(), input.pointerLocked
input.vibrate(strength, ms)
```
| 액션 | 키보드/마우스 | 게임패드 | 비고 |
|---|---|---|---|
| `moveX`/`moveY` | A D / W S | 왼쪽 스틱 | 도보 |
| `look` | 마우스 | 오른쪽 스틱 | |
| `sprint` | Shift | A(×) 홀드 | |
| `jump` | Space | X(□) | |
| `crouch` | Ctrl | L3 | P1 |
| `interact` | F | Y(△) | 탑승/하차/상호작용 |
| `attack` | 마우스 좌 | RT | |
| `aim` | 마우스 우 | LT | |
| `reload` | R | B(○) | |
| `weaponNext`/`weaponPrev` | 휠, E / Q | D패드 좌우 | |
| `weaponWheel` | Tab 홀드 | LB 홀드 | |
| `throttle` | W | RT | 차량 |
| `brake` | S | LT | 정지 시 후진 |
| `steer` | A D | 왼쪽 스틱 X | +1 = 우 |
| `handbrake` | Space | A(×) | |
| `horn` | H | L3 | |
| `headlights` | L | D패드 위 | |
| `radioNext`/`radioPrev` | E / Q | D패드 좌우 | 차량 |
| `camera` | V | R3 | 시점 전환 |
| `lookBehind` | C | RB | |
| `map` | M | Select | |
| `pause` | Esc / P | Start | |
| `photo` | F2 | — | |
| `phone` | T | D패드 아래 | P1 |

### 6.7 광원 고정 규칙 (성능 핵심)
씬의 Light 개수가 바뀌면 three.js가 모든 재질을 재컴파일한다. 그래서:
- 씬에 직접 `Light`를 추가/제거하는 것은 **env만** 한다. 다른 시스템은 금지.
- 지역 광원이 필요하면 매 프레임 `ctx.sys.env.lights.submit(desc)`(즉시 모드). env가 고정 개수의 풀에 우선순위로 배정한다.
- 나머지 수백 개의 광원은 "발광 재질 + 블룸 + 글로우 스프라이트 + 바닥 라이트 풀 데칼(가산 블렌딩)"로 표현한다.

### 6.8 재질·셰이더 규칙
- 조명받는 모든 재질은 생성 직후 `ctx.materials.register(mat)`(캐스케이드 그림자·대기 안개·전역 패치 적용).
- `onBeforeCompile`을 직접 대입하지 말고 `ctx.materials.patch(mat, key, hook, defines?)`를 쓴다(합성 가능, 캐시 키 자동).
- 전역 유니폼은 `ctx.uniforms`의 **같은 객체**를 공유한다(§7.5). 자체 ShaderMaterial은 `...ctx.uniforms.pick('uTime', 'uSunDir')`처럼 참조로 넣는다.
- 커스텀 ShaderMaterial은 `shaderlib`의 안개 청크(`bpFogPars`, `bpApplyFog`)를 포함해 대기와 일치시킨다.
- 투명체: `depthWrite:false`, 명시적 `renderOrder`. 유리와 파티클이 서로를 뚫지 않게 한다.

### 6.9 월드 스트리밍
- 타일 128 m. 레벨: 0(근경, 풀 디테일 + 콜라이더) / 1(중경) / 2(원경).
- 레이어가 `world.registerLayer`로 등록하면 타일 매니저가 포커스 거리(`quality.tileNear/tileMid`)에 따라 빌드·교체·해제를 스케줄러로 시분할 실행한다(§7.12).
- 프레임 히치 금지: 빌드 코드는 제너레이터로 쓰고 2–4 ms마다 `yield`.

### 6.10 물리 규약
- 중력 (0, −9.81, 0). 고정 스텝 1/60.
- 충돌 그룹(`physics.G`): `STATIC, VEHICLE, CHARACTER, PROP, DEBRIS, SENSOR, WHEEL`. `physics.groups(member, filter)`로 패킹.
- 모든 콜라이더에 `physics.setUserData(collider, {type, ref, surface?})`. `type`: `ground | building | prop | vehicle | character | water | trigger`.
- 표면 종류 `surface`: `asphalt | concrete | paver | sand | grass | dirt | metal | wood | water`.

### 6.11 국제화
기본 한국어, 영어 지원. 문자열은 각 모듈이 `i18n.add('ko', {...})`, `i18n.add('en', {...})`로 등록하고 `i18n.t('hud.wanted')`로 읽는다. 키는 `<모듈>.<이름>`. 하드코딩된 사용자 노출 문자열 금지.

---

## 7. 코어 API 계약 (WP-S1 구현, 전원 사용)

### 7.1 `boot(opts)` — `src/boot.js`
```ts
boot({ canvas?, params?, only?, stub?, onProgress? }): Promise<ctx>
```
`index.html`은 URL 파라미터로 `boot()`를 부른다. `dev/*.html` 하네스는 옵션을 직접 넘긴다.

**URL 파라미터**: `only`, `stub`, `autostart=1`(메뉴 생략), `test=1`, `seed`, `time=18.5`, `weather=rain`, `quality=low|medium|high|ultra`, `pos=x,z,heading`, `vehicle=<id>`(스폰 후 탑승), `nohud=1`, `lang=ko|en`, `mute=1`, `debug=1`, `fast=1`(초기 타일 반경 축소), `scale=<renderScale>`, `fps=1`.

### 7.2 디버그/자동화 `window.__bp`
```ts
__bp.ctx
__bp.ready: Promise<void>                 // 부팅 완료(mode가 'menu' 또는 'playing')
__bp.errors: {sys, phase, message, stack}[]
__bp.fallbacks: {name, reason}[]
__bp.state(): object                      // 아래 스냅샷(JSON 직렬화 가능)
__bp.step(seconds, {render=false}?): Promise<void>   // 고정 스텝 진행, 스텝 사이 매크로태스크 양보(§13.4). 반드시 await
__bp.render(n=1): Promise<void>
__bp.setManual(bool)
__bp.teleport(x, z, heading=0, y?): Promise<void>     // 발밑 콜라이더 준비 후 resolve(§13.4)
__bp.setTime(hours); __bp.setWeather(type, instant=true); __bp.setQuality(tier)
__bp.spawnVehicle(blueprintId, {x, z, heading}?): number   // 기본: 플레이어 앞 6 m
__bp.enterVehicle(id?); __bp.exitVehicle()
__bp.input(actions, seconds=0)            // 가상 입력 유지. 예: {throttle:1, steer:-0.3}
__bp.camera({mode?, yaw?, pitch?, distance?, position?, lookAt?, fov?})
__bp.give({money?, weapon?, ammo?, wanted?, health?})
__bp.startMission(id)
```
`state()`: `{ mode, frame, simTime, fps, quality, player:{x,y,z,heading,health,armor,inVehicle,vehicleId,speedKmh}, env:{hours,weather,night}, wanted, money, mission, counts:{vehicles,characters,tilesBuilt,tilesPending}, render:{drawCalls,triangles,renderScale,programs}, errors, fallbacks }`.

### 7.3 `ctx.physics`
```ts
physics.world                              // RAPIER.World
physics.G; physics.groups(member, filter): number
physics.step()                             // main만 호출
physics.setUserData(collider, data); physics.userData(colliderOrHandle)
physics.track(body); physics.untrack(body); physics.interpolated(body, outPos, outQuat)
physics.raycast(origin, dir, maxDist, {groups?, excludeBody?, excludeCollider?, solid=true}?)
        → {collider, toi, point, normal, userData} | null      // 반환 객체는 재사용됨
physics.sphereCast(origin, dir, radius, maxDist, opts?) → 같은 형식 | null
physics.overlapSphere(center, radius, groups, cb(collider, userData))
physics.onContactForce(fn({a, b, ua, ub, force, point?}))      // 스텝 후 배출. 콜라이더가 이벤트 활성화 필요
physics.onCollision(fn({a, b, ua, ub, started}))
physics.staticGroup(): { addBox({x,y,z, hx,hy,hz, rotY?|quat?, userData, friction?}), addCylinder(...),
                         addTrimesh(vertices: Float32Array, indices: Uint32Array, userData),
                         addConvex(points, userData), dispose() }   // 타일 단위 정적 콜라이더 묶음
physics.removeBody(body); physics.removeCollider(collider)
physics.debugLines(): {vertices, colors} | null
```

### 7.4 `ctx.scheduler`
```ts
scheduler.add(gen: Generator | (() => Generator), {priority=0, label}?): Promise<any>
scheduler.run(budgetMs)          // main이 매 프레임 호출
scheduler.setBudget(ms); scheduler.pending: number; scheduler.idle(): Promise<void>
```

### 7.5 `ctx.uniforms` (공유 전역 유니폼, 값 갱신 주체)
`uTime`(main) · `uCameraPos`(camera/gfx) · `uViewport`(gfx) · `uSunDir`, `uSunColor`, `uMoonDir`, `uAmbientSky`, `uAmbientGround`, `uFogColor`, `uFogSunColor`, `uFogDensity`, `uFogHeight`, `uNight`(0..1), `uCityLights`(0..1), `uWetness`(0..1), `uRain`(0..1), `uWind`(vec3: xz 방향·y 세기), `uLightning`(0..1), `uExposure`(전부 env).
`uniforms.pick(...names)` → `{uTime: <같은 객체>, ...}`.

### 7.6 `ctx.materials`
```ts
materials.register(mat, opts?): mat
materials.patch(mat, key, hook(shader, renderer), defines?): mat
materials.addGlobalPatch(key, {hook, defines?, filter?(mat)})    // 등록된 모든 재질(기존+이후)에 적용
materials.removeGlobalPatch(key)
materials.all: Set<Material>
```

### 7.7 `ctx.texgen`
```ts
texgen.bake({size=512|[w,h], fragment /* GLSL: vec4 bake(vec2 uv) 본문 */, uniforms?, type='ubyte'|'half',
             colorSpace='srgb'|'linear', wrap='repeat', mipmaps=true, name}): THREE.Texture
texgen.normalFromHeight(heightTex, {strength=1, size?}): THREE.Texture
texgen.canvas(w, h, draw(ctx2d, w, h), {colorSpace='srgb', mipmaps=true, wrap, anisotropy?}): THREE.CanvasTexture
texgen.glsl.noise                 // hash/value/simplex/fbm/voronoi GLSL 함수 문자열
texgen.scale(size): number        // quality.textureScale 반영(2의 거듭제곱)
```
타일링 재질 텍스처는 GPU 베이크(`texgen.bake`)를 우선한다(모바일에서도 수 ms). 글자·표지·도색은 `texgen.canvas`.

### 7.8 `ctx.assets`
```ts
assets.glb(url): Promise<{scene, animations, userData}>   // 캐시됨. Meshopt 디코더 항상 설정
assets.json(url): Promise<any>
assets.font(family): Promise<void>                        // 캔버스에 쓰기 전 반드시 await
```
모델 매니페스트: `assets/models/<group>/manifest.json`.

### 7.9 `ctx.settings` / `ctx.save` / `ctx.i18n`
```ts
settings.get(path, def?); settings.set(path, value)       // 'graphics.tier', 'audio.master', 'controls.mouseSens', 'game.lang' ...
save.registerProvider(name, {serialize(): any, deserialize(data)})
save.saveGame(slot='auto'): boolean; save.loadGame(slot='auto'): boolean; save.hasGame(slot?): boolean; save.clear(slot?)
i18n.add(lang, dict); i18n.t(key, vars?); i18n.lang; i18n.setLang(lang)
```
저장소 키: `byeolpo.settings.v1`, `byeolpo.save.v1.<slot>`.

### 7.10 `ctx.debug`
`debug.log(tag, ...a)`, `debug.warn`, `debug.enabled`, `debug.gui`(lil-gui, `?debug=1`일 때만 존재), `debug.line(a, b, color, ttl)`, `debug.sphere(c, r, color, ttl)`, `debug.text(key, value)`(오버레이). 콘솔 스팸 금지.

### 7.11 `ctx.mathx` / `ctx.rng`
`mathx`: `clamp, lerp, damp(a, b, lambda, dt), smoothstep, angleDelta, wrapAngle, headingToDir(h, out), dirToHeading(x, z), tmpV3(i), tmpQ(i)`(풀링된 임시 객체), `remap`.
`rng(seedString)` → `{next(), range(a,b), int(a,b), pick(arr), weighted(items, weights), chance(p), fork(label)}`(결정적).

### 7.12 `ctx.sys.world` (코어 구현: 타일 매니저 + 레이어 레지스트리)
```ts
world.tileSize                                           // 128
world.registerLayer({ name, levels: number[],
   build(tile, level): Generator<void, Built>,           // yield로 시분할
   // Built = { object3d?, colliders?(group: StaticGroup): void, lights?: LightSource[], dispose?() }
})
world.setFocus(pos, vel?)                                // camera가 매 프레임
world.ready(radius): Promise<void>                       // 반경 내 타일이 요구 레벨로 빌드 완료(레벨0은 콜라이더 포함)
world.heightAt(x, z, yHint?): number                     // 지표 높이(고가도로는 yHint로 구분)
world.surfaceAt(x, z): Surface
world.setHeightProvider(fn); world.setSurfaceProvider(fn)   // ground/terrain이 등록
world.waterLevel; world.isWater(x, z)
world.tileAt(x, z); world.tilesInRadius(pos, r, out[])
world.lightSources                                       // 정적 광원 공간 인덱스: query(pos, radius, out[])
world.stats: {built, building, pending}
```
`tile = { ix, iz, key, x0, z0, x1, z1, cx, cz, level }`. `LightSource = {x, y, z, color, intensity, radius, kind: 'lamp'|'sign'|'window'|'signal'}`.

---

## 8. 검증 프로토콜·코딩 규칙·보고 형식

### 8.1 도구 (WP-S2 구현, `byeolpo/`에서 실행)
```bash
node tools/shot.mjs --url "index.html?autostart=1&time=18&quality=high" --out <png> \
     [--size 960x540] [--mobile] [--step 2] [--eval "<js>"]... [--frames 3] [--script file.mjs] [--timeout 180]
node tools/smoke.mjs                 # 표준 부팅 시나리오 + 불변식 검사
node tools/sheet.mjs --out sheet.png a.png b.png ...     # 여러 장을 한 장의 콘택트 시트로
node tools/build-models.mjs [--group vehicles|characters|props] [--only <name>]
npm test                             # node --test (tests/*.test.mjs, three/rapier 해석 로더 포함)
node tools/serve.mjs [--port N]      # 수동 확인용. 도구들은 자체 임시 서버를 쓴다
```
- `shot.mjs`는 임시 포트로 자체 서버를 띄우고, `__bp.ready`를 기다리고, 결과 JSON(`{ok, errors, consoleErrors, state, ms}`)을 출력한다. 페이지 오류가 있으면 종료 코드 1.
- `--script`: `export default async function ({page, bp, shot}) {}` — 여러 장 촬영·복잡한 시나리오용.

### 8.2 검증 환경의 한계
- 헤드리스 Chromium은 **SwiftShader 소프트웨어 렌더링**(GPU 없음)이다. 매우 느리다. 반복 작업은 640×360~960×540으로 하고, 최종 확인만 1280×720.
- 성능(fps) 수치는 이 환경에서 의미가 없다. 성능은 **드로우콜·삼각형·패스 수·CPU ms(스텝 시간)**로 판단한다.
- CPU 4코어를 여러 에이전트가 나눠 쓴다. 불필요한 반복 렌더를 피하고, 한 번에 하나의 브라우저만 띄운다.
- 소리는 들을 수 없다. 오디오는 OfflineAudioContext 렌더 → 수치/스펙트로그램으로 검증.

### 8.3 시각 검증 루프 (비주얼을 만드는 WP는 필수)
1. 스크린샷을 찍는다 → 2. **Read 도구로 직접 본다** → 3. §3.3 규칙과 자기 WP 수용 기준에 비춰 결함을 3개 이상 찾는다 → 4. 고친다 → 5. 최소 3회 반복.
여러 각도·시간대(정오/황혼/밤)·날씨에서 본다. 한 장의 좋은 각도만으로 통과시키지 않는다.

### 8.4 코딩 규칙
- 파일 상단에 튜닝 상수 블록. 매직 넘버를 코드 깊숙이 묻지 않는다.
- 핫패스 할당 금지, `traverse` 남용 금지, 정적 메시는 `matrixAutoUpdate = false`.
- 타일 해제 시 지오메트리·텍스처·콜라이더를 반드시 `dispose`.
- 결정성: 월드 생성은 `ctx.rng`만(시드 고정). 연출용 무작위만 `Math.random` 허용.
- 모바일 주의: 프래그먼트 셰이더에서 월드 좌표를 쓰면 `highp`. 셰이더당 텍스처 ≤ 12. 최대 텍스처 4096. `OffscreenCanvas` 없을 때의 폴백.
- 주석은 "왜"만. 한국어/영어 모두 가능.

### 8.5 최종 보고 형식 (모든 에이전트)
```
status: done | partial | blocked
summary: 무엇을 만들었나 (10줄 이내)
files: 만든/고친 파일 목록
verification: 실제로 실행한 검증과 결과 (명령, 통과/실패, 스크린샷 경로)
knownIssues: 알려진 문제·타협 (없으면 "없음"이라고 쓰지 말고 찾아볼 것)
contractNotes: 계약 확장/해석/다른 WP에 알릴 것
coreRequests: 코어(S1/S2)에 필요한 수정
next: 이어서 하면 좋은 일 (P1/P2 중 못 한 것)
```

---

# Part II — 작업 패키지(WP) 사양

## 9. 작업 패키지

표기: **소유** = 이 WP만 만들고 고치는 파일. **의존** = 호출하는 다른 시스템. **수용** = 완료 조건(전부 실제 실행으로 확인).

### 빌드 단계
| 단계 | WP |
|---|---|
| 기초 | S1 코어 런타임 · S2 도구/파이프라인 |
| 라운드 1 | A 렌더 · B 환경 · C 도시 데이터 · F1 차량 아트 · F2 차량 역학 · G1 캐릭터 아트 · G2 캐릭터 런타임 · P 프롭 아트 · L 오디오 · K UI 셸 |
| 라운드 2 | D1 지면/도로 · D2 지형/물/프롭 배치 · E 건물 · H1 교통 · H2 보행자 · I 플레이어/무기 · J 카메라 · K2 미니맵/지도 · V 이펙트 |
| 라운드 3 | H3 경찰/수배 · M1 미션/스토리 · M2 경제/활동 · E2 랜드마크/간판 · INT 통합 |
| 라운드 4+ | QA · 적대적 리뷰 · 비주얼/성능 폴리시 |

---

### 9.S1 코어 런타임
**소유**: `index.html`, `package.json`, `.gitignore`, `css/boot.css`(초기 버전; 이후 K가 인수), `src/boot.js`, `src/main.js`, `src/manifest.js`, `src/core/**`, `src/_stubs/**`, `src/world/world.js`, `src/world/tiles.js`, `src/vehicles/blueprints.js`.

**P0**
- §6·§7 전체를 구현한다. `index.html`: `<canvas id="game">`, `<div id="ui-root">`, 부팅 화면 `#boot`(`#boot-title`, `#boot-bar`, `#boot-label`, `#boot-tip`), 치명 오류 `#fatal`, import map, 모바일 뷰포트 메타(`viewport-fit=cover`, 확대 금지), `css/fonts.css`·`css/boot.css`·`css/hud.css`·`css/menu.css`·`css/touch.css` 링크(없는 파일은 빈 파일로 생성).
- `package.json`: `{"name":"byeolpo","private":true,"type":"module"}` + 스크립트(`serve`, `test`, `smoke`, `models`).
- 타일 매니저(§6.9, §7.12): 포커스 기반 레벨 배정, 히스테리시스(경계 +16 m), 우선순위(가까운 타일·시야 방향 먼저), 스케줄러 시분할, 레벨 교체 시 새 것이 준비된 뒤 이전 것 해제(구멍 없음), 정적 콜라이더 그룹은 레벨 0에서만, `world.ready`.
- `src/vehicles/blueprints.js`: §9.F0 표 그대로.
- **모든 시스템의 스텁**(`src/_stubs/<name>.js`): §9의 공개 API를 빠짐없이 갖추고 최소 동작한다.
  - `gfx`: 포스트 없는 기본 렌더 + stats. `env`: 고정 정오 태양(그림자 1개) + 반구광 + 단색 하늘, `lights.submit` no-op, 유니폼 기본값. `fx`/`audio`/`radio`: no-op(핸들 더미 반환).
  - `propArt`/`vehicleArt`/`characterArt`: 플레이스홀더(박스 프롭, 블루프린트 치수의 박스 차 + 원통 바퀴 4개, 캡슐 인간 + 부착점 Object3D).
  - `city`: 빈 CityData(경계·스폰만), 질의는 null/빈 배열. `terrain`/`props`/`buildings`/`landmarks`/`traffic`/`peds`/`police`/`weapons`/`economy`/`missions`/`activities`/`minimap`/`touch`: API만 있는 no-op.
  - `ground`: 타일마다 격자 텍스처 평지 + 정적 콜라이더. 원점 근처에 **테스트 야드**(10°·20° 경사로, 0.15 m 연석, 계단, 벽, 박스 더미, 점프대).
  - `vehicles`/`characters`: 키네마틱 단순 구현(컨트롤대로 평면 이동)으로 API 충족. `player`: 카메라 기준 WASD 이동, F로 가까운 차량 탑승(워프), 주행. `camera`: 단순 3인칭 추적 + `__bp.camera` 오버라이드. `hud`: fps 텍스트. `menu`: 즉시 playing으로.
- 부팅 진행률 이벤트, 치명 오류 화면, 컨텍스트 로스트 처리(일시정지 + 안내), 탭 숨김 시 일시정지.

**수용**: 스텁만으로 부팅 → 테스트 야드에서 걷기·박스 차 탑승·주행이 `__bp.input` + `__bp.step`으로 동작. `?only=`/`?stub=` 동작. 일부러 예외를 던지는 임시 시스템으로 오류 격리 확인(확인 후 삭제). 30초 스텝 동안 `__bp.errors` 0. 스텁 API가 §9와 일치.

### 9.S2 도구·파이프라인
**소유**: `tools/**`, `dev/viewer.html`, `dev/_harness.js`, `tests/**`(초기), `assets/fonts/**`, `css/fonts.css`, `manifest.webmanifest`, `assets/icons/app-*.png`, `docs/TESTING.md`.

**P0**
- §8.1의 모든 도구. Playwright는 `createRequire(import.meta.url)('playwright')`로 로드(전역 설치: `/opt/node-tools/node_modules`). 브라우저 실행 옵션 기본값으로 WebGL2 동작 확인됨.
- `tools/register.mjs`: Node에서 `three`, `three/addons/*`, `rapier` 지정자를 `vendor/` 경로로 해석하는 로더 등록. `npm test` = `node --import ./tools/register.mjs --test tests/`.
- **모델 파이프라인**: `tools/modelgen/<group>/index.js`가 `export async function build({THREE, addons, only})` → `[{ name, scene, animations?, extras?, textures? }]`를 반환. `build-models.mjs`가 헤드리스 Chromium에서 `tools/modelgen/page.html`을 열어 실행하고 `GLTFExporter`(binary)로 내보내 `assets/models/<group>/<name>.glb`와 `manifest.json`(`{name, file, bytes, triangles, extras}`)을 쓴다. `textures`는 `assets/textures/<group>/*.png`. 가능하면 meshopt 압축(`gltfpack` npm; 실패 시 무압축으로 폴백하고 보고). `_`로 시작하는 커스텀 어트리뷰트(`_AO` 등) 보존 확인.
- 샘플 그룹 `_sample`(정육면체 + 회전 애니메이션)로 파이프라인 왕복(생성 → GLB → `assets.glb` 로드 → 뷰어 스크린샷)을 증명.
- `dev/viewer.html?model=<path>&env=studio|day|dusk|night&lod=0&angle=30&dist=&anim=<clip>&t=<sec>`: 실제 gfx/env(`boot({only:['gfx','env']})`)로 모델을 보여 준다. `window.__viewer.ready`, `setAngle(deg)`, `setAnim(name, t)`. `shot.mjs --viewer <model> --angles 0,60,120,180,240,300 --sheet out.png`.
- `dev/_harness.js`: `createHarness({only, params})` → ctx. WP 하네스 페이지의 공통 부트스트랩.
- 폰트: `/tmp/claude-0/s/927964495138/scratchpad/fonts/`의 OFL TTF(Black Han Sans, Do Hyeon, Gothic A1)를 `pyftsubset`으로 서브셋(ASCII + KS X 1001 한글 2,350자 + 기호 `₩·…—`) → woff2. 표시용 2종(Black Han Sans, Do Hyeon)만 번들, 본문은 시스템 폰트 스택. 합계 ≤ 600 KB. OFL 전문 동봉.
- PWA 기본: `manifest.webmanifest`(가로 고정, 전체화면), 앱 아이콘(코드로 생성: 남색 바탕 + 청록 별 + 호박색 수평선).

**수용**: 모든 도구가 스텁 게임에서 통과. `npm test` 통과(샘플 테스트 포함). `docs/TESTING.md`에 사용법·예제·소요 시간 기록.

---

### 9.A 렌더 파이프라인 — 시스템 `gfx`
**소유**: `src/render/**`, `dev/gfx.html`. **의존**: 코어.

```ts
gfx.renderer; gfx.composer
gfx.render(dt)                         // main이 마지막에 호출
gfx.renderScale; gfx.depthTexture      // 소프트 파티클·물용 씬 깊이
gfx.stats: {fps, frameMs, drawCalls, triangles, programs, textures, geometries, renderScale}
gfx.fx: {                              // 매 프레임 읽는 평범한 숫자들. 다른 시스템이 써 넣는다
  exposure, bloomStrength, bloomRadius, bloomThreshold, aoIntensity, aoRadius,
  dofEnabled, dofFocus, dofAperture, vignette, grain, chromaticAberration,
  saturation, contrast, temperature, tint, lift:[r,g,b], gamma:[r,g,b], gain:[r,g,b],
  speedBlur, damageFlash, wetLens, fade, letterbox }
gfx.setGrade(partial)                  // fx에 부드럽게 블렌드
gfx.worldToScreen(v3, out): boolean; gfx.screenRay(x, y, outOrigin, outDir)
gfx.capture(): Promise<Blob>           // 포토 모드
gfx.layers: {DEFAULT, NO_SHADOW, FX, UI3D}
```
**P0**
- WebGLRenderer(`antialias:false`, `powerPreference:'high-performance'`, sRGB 출력, 렌더러 톤매핑 끔). 깊이 정밀도 대책(near 0.25 / far 9000, 가능하면 reversed depth — vendor 소스로 지원 확인).
- HDR 체인: 씬 → HalfFloat RT(MSAA 티어별, depthTexture) → [GTAO(깊이 재사용, 추가 씬 패스 없음)] → 블룸(HDR 임계, 밉 체인) → **최종 패스 1개**(블룸 합성, 노출, AgX 또는 ACES 톤매핑, 리프트/감마/게인·채도·대비·색온도, 비네트, 그레인, 미세 색수차, 속도 방사 블러, 피격 플래시, 페이드/레터박스) → SMAA/FXAA.
- low 티어는 패스를 최소화(RT 1장 + 최종 패스 안에서 FXAA).
- 동적 해상도(§4.1), 리사이즈/회전/`visualViewport`, 컨텍스트 로스트.
- `renderer.info.autoReset = false`로 프레임 합산 통계.
- 노출: `fx.exposure` 목표값으로 눈 적응 속도에 맞춰 보간.

**P1**: DOF(ultra·포토 모드), 젖은 렌즈 물방울, 렌즈 플레어 훅, 자동 노출 측광. **P2**: 카메라 모션 블러(깊이 재투영), TAA.

**수용**: `?only=gfx,env`에서 티어 4종 스크린샷. HDR 발광 테스트 오브젝트로 블룸·톤매핑 확인. 리사이즈 중 오류 없음. 티어별 패스 수·RT 메모리 표. `__bp.state().render` 채워짐.

### 9.B 환경 — 시스템 `env`
**소유**: `src/env/**`, `dev/env.html`. **의존**: 코어, gfx(`fx`·`setGrade`).

```ts
env.time: {hours, day, scale /* 실초당 게임 분, 기본 0.5 */, paused}; env.setTime(h)
env.sun: {dir, color, intensity, elevation}; env.moon: {dir, phase, intensity}
env.night; env.cityLights                       // 0..1 (유니폼에도 반영)
env.weather: {type, cloudCover, rain, fog, wetness, wind: Vector3, lightning}
env.setWeather(type, transitionSec=30); env.weatherAuto
        // type: clear | cloudy | overcast | drizzle | rain | storm | fog
env.envMap                                      // PMREM, scene.environment에도 설정
env.lights.submit({type:'point'|'spot', position, color, intensity, distance, direction?, angle?, penumbra?, priority})
env.lights.maxPoint; env.lights.maxSpot
env.fogGLSL: {pars, apply}                      // 커스텀 셰이더용: vec3 bpApplyFog(vec3 color, vec3 worldPos)
```
**P0**
- 태양·달 천체 위치(위도 35°, 5월 초), 24시간 주기, 시작 08:30.
- 하늘 셰이더: 대기 산란(레일리+미), HDR 태양 원반, 달(위상), 별(등급 분포·반짝임), 지평선 헤이즈, 야간 도시 광해 글로우, 날씨에 따른 탁도/회색화.
- 구름: `2d`(FBM 2겹, 태양광 가장자리, 노을 색) / `vol`(저해상도 레이마칭, high 이상).
- 태양광 = 캐스케이드 그림자(three `CSM` 또는 자체 구현). 밤에는 같은 광원이 달빛 역할(황혼에 크로스페이드). 태양 방향은 0.2° 단위로 양자화해 그림자 떨림 방지. 캐스케이드/맵 크기/거리는 티어 값.
- `materials.addGlobalPatch`로 모든 등록 재질에 캐스케이드 그림자 + 대기 안개(높이 안개 + 태양 방향 산란 글로우) 적용. `THREE.ShaderChunk`의 fog 청크를 초기에 교체.
- 환경맵: 하늘을 큐브 RT로 렌더 → PMREM → `scene.environment`. 태양 이동/날씨 변화 시 시분할 갱신(면당 1프레임).
- 날씨 상태기계 + 자동 진행(마르코프). 파라미터 보간: 구름량, 강수, 안개, 바람, **젖음**(비 60초에 포화, 5분에 건조), 태양 감쇠, 하늘 채도, 노출·그레이드 목표(→ `gfx.setGrade`).
- 비: 카메라 주변 인스턴스 빗줄기(GPU 애니메이션, 바람 기울기) + 지면 튐. 번개: `uLightning` 플래시 + `env:lightning`.
- 광원 풀: 고정 개수 Point/Spot을 씬에 상주(강도 0), `submit`을 우선순위·거리로 배정, 페이드 인/아웃. **풀 배정이 바뀌어도 프로그램 재컴파일이 없어야 한다.**
- 전역 유니폼(§7.5) 갱신.

**P1**: 태양 렌즈 플레어(차폐 테스트), 벚꽃잎·먼지 대기 입자 연동, 실내/지붕 아래 비 차폐. **P2**: 갓레이, 무지개.

**수용**: 0, 5.5, 6.5, 9, 12, 17.5, 18.8, 19.6, 22시(맑음) + 정오·밤의 날씨 7종 콘택트 시트. 스텁 야드에서 그림자·안개 확인. 광원 `submit` 변화 전후 `renderer.info.programs` 개수 불변. 밤이 "영화적으로 읽히는" 밝기(칠흑 금지).

### 9.C 도시 데이터 — 시스템 `city`
**소유**: `src/city/**`, `docs/CITYDATA.md`, `tests/city.*.test.mjs`, `tools/citymap.mjs`. **의존**: 코어(rng). **생성 코드는 THREE·DOM에 의존하지 않는 순수 JS**(Node 테스트 가능).

**거시 배치(직접 설계, 좌표는 가이드)**: 경계 X∈[−1900, 1900], Z∈[−1500, 1500]. 남쪽이 바다, 해안선 Z≈+500~+700, 중앙에 만(灣). 중앙동 (0, −150) 부근 · 옛골 (−450, 300) 수변 · 새벽항 (1100, 550) · 무쇠 공단 (1300, −200) · 은모래 (−1200, 520) · 가온 (−1100, −800) · 미리내천 x≈−500 남북 관통 · 별섬 만 어귀 · 별포대교(만 어귀 횡단, 상판 +28 m, 접속 램프 경사 ≤ 6%) · 해안순환로 · 북/북동 원경 언덕. 격자 방향은 지구마다 다르게(중앙동 정남북, 옛골 20° 회전 + 불규칙, 항만은 해안선 정렬).

**도로 규격**
| class | 차로 | 차로폭 | 보도 | 제한속도 | 비고 |
|---|---|---|---|---|---|
| `highway` | 편도 3 | 3.5 | 없음(갓길 1.5, 중앙분리대 1.0) | 80 km/h | 가드레일, 고가 가능 |
| `arterial` | 편도 2–3 | 3.3 | 4–5 m(가로수) | 50 | 중앙선 이중 황색/분리대 |
| `street` | 편도 1 | 3.2 | 2.5–3 m | 40 | 일부 노상 주차 |
| `alley` | 공유 1(폭 5–6) | — | 없음 | 20 | 옛골 |
신호등: arterial↔arterial, arterial↔street. 그 외는 양보.

**CityData 스키마** (`city.data`; 세부는 구현 후 `docs/CITYDATA.md`에 확정 기록)
```ts
{ seed, bounds, tileSize,
  districts: [{id, name:{ko,en}, type, polygon, center}],
  roads: { nodes: [{id, x, y, z, kind, signal?, edges, polygon}],
           edges: [{id, a, b, class, points /* [x,y,z][] 중심선 */, width, lanes:{fwd, back}, laneWidth,
                    sidewalk:{left, right}, median, speedLimit, name:{ko,en}, elevated?, parking?}] },
  lanes: [{id, edge, dir, index /* 0 = 중앙선 쪽 */, pts: Float32Array /* xyz, 진행 방향 */, cum: Float32Array, len,
           width, speedLimit, fromNode, toNode, next /* connector ids */, left, right, kind}],
  connectors: [{id, node, from, to, pts, cum, len, turn:'L'|'S'|'R'|'U', phase, conflicts}],
  signals: [{node, cycle, offset, phases:[{green /* connector ids */, walk /* crosswalk ids */, duration, yellow}]}],
  crosswalks: [{id, node, a, b, width}],
  walk: { nodes: Float32Array /* xyz */, edges: [{a, b, kind:'sidewalk'|'crosswalk'|'path'|'plaza', crosswalk?}], adj },
  blocks: [{id, polygon, district, lots}],
  lots: [{id, block, polygon, use, frontage, building?}],
  buildings: [{id, lot, type, footprint, height, floors, floorHeight, style, palette, roof, seed, tiers,
               entrance:{x, z, dirX, dirZ}, shops?: [{name, kind}], poi?}],
  props: 타일별 묶음 [{type, x, y, z, rot, scale?, variant?, data?}],
  wires: [{a:[x,y,z], b:[x,y,z], sag}],
  parking: [{x, y, z, heading, kind:'curb'|'lot', district}],
  pois: [{id, type, name:{ko,en}, x, y, z, heading, building?}],
  spawn: {player:{x, z, heading}, safehouse},
  water: {level, coast /* 폴리라인 */, river},
  terrain: {…파라미터}, tiles: {cols, rows, originX, originZ, index}
}
```
**질의 API**
```ts
city.data; city.ready
city.nearestLane(x, z, {maxDist=30, heading?}?) → {lane, s, dist, x, y, z} | null
city.lanePos(lane, s, out); city.laneDir(lane, s, out)
city.route(from:{x,z}, to:{x,z}) → {points: Float32Array, length, steps: [{lane|connector, id}]} | null
city.signalState(connectorId, t=ctx.time.sim): 0|1|2      // 적/황/녹
city.walkSignal(crosswalkId, t?): boolean
city.nearestWalkNode(x, z, maxDist?); city.walkPath(fromNode, toNode)
city.randomLanePoint(center, minR, maxR, rng); city.randomWalkNode(center, minR, maxR, rng)
city.districtAt(x, z); city.surfaceAt(x, z); city.groundY(x, z, yHint?); city.isRoad(x, z)
city.poi(id); city.poisOfType(type); city.nearestPoi(type, x, z)
city.terrainHeight(x, z)                                   // 순수 함수(해변·해저·호안·원경 언덕)
```
**P0**: 위 전부. POI 필수 목록 — 안가(옥탑방) 1, 별빛카센터(도색/수리) 3, 무기상 2, 병원 2, 경찰서 3, 주유소 4, 편의점 12+, 미션 의뢰 지점(인물별), 레이스 출발 6, 택시 승강장, 버스 정류장, 수집품 후보 60+, 스턴트 점프 후보 12, 포토 스팟 15.
- 프롭 배치 데이터: 가로등(street 28–35 m 교차 배치, arterial 양측), 가로수(보도 식수대 8–10 m; 미리내천·은모래로는 벚나무 열), 신호등 마스트, 표지, 벤치, 휴지통, 버스 쉘터, 옛골 전봇대(≈30 m, `wires` 포함), 볼라드, 소화전, 자판기, 야시장 포장마차 군집, 항만 컨테이너 적재·크레인, 방파제 테트라포드, 정박 어선, 해변 파라솔.
- 건물 스펙: 지구별 높이 분포·유형·팔레트·지붕 유형·1층 상가(가상 브랜드 배정)·출입구는 도로를 향함.
- 성능: 생성 ≤ 1.5 s(데스크톱 Node 기준), `nearestLane` 평균 < 20 µs(공간 해시), `route` 보통 < 5 ms.
- 디버그 지도 렌더(`tools/citymap.mjs` → PNG): 반드시 직접 보고 배치를 다듬는다.

**수용(Node 테스트)**: 결정성(같은 시드 → 같은 해시) · 주행 차로 그래프 강연결(막다른 길 예외 표시) · 커넥터 끝점이 차로 끝점과 0.05 m 이내 · 최소 곡률 반경 ≥ 6 m · 건물·도로 비중첩 · 모든 POI가 도로와 보행 그래프에서 도달 가능 · 신호 위상이 상충 녹색 없이 모든 커넥터를 포함 · 100개 무작위 경로 성공.

---

### 9.F0 차량 블루프린트 (코어 `src/vehicles/blueprints.js`, 읽기 전용)
| id | 이름 | class | 길이 | 폭 | 높이 | 축거 | 윤거 | 바퀴R | 질량 | 좌석 | 최고 km/h | 0–100 s | 구동 | 엔진 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `bom` | 봄 / Bom | compact | 3.60 | 1.60 | 1.49 | 2.40 | 1.42 | 0.28 | 950 | 4 | 150 | 13.0 | FWD | i3 |
| `garam` | 가람 / Garam | sedan | 4.75 | 1.85 | 1.45 | 2.80 | 1.60 | 0.33 | 1450 | 4 | 195 | 9.5 | FWD | i4 |
| `garam_taxi` | 별포택시 | sedan | ← | ← | ← | ← | ← | ← | 1480 | 4 | 185 | 10.5 | FWD | i4 |
| `garam_police` | 순찰차 | sedan | ← | ← | ← | ← | ← | ← | 1560 | 4 | 220 | 7.0 | AWD | v6 |
| `narae` | 나래 GT | coupe | 4.40 | 1.88 | 1.28 | 2.60 | 1.62 | 0.34 | 1400 | 2 | 260 | 5.2 | RWD | v6 |
| `hwarang` | 화랑 | super | 4.55 | 1.98 | 1.16 | 2.68 | 1.68 | 0.35 | 1500 | 2 | 320 | 3.2 | AWD | v8 |
| `taebaek` | 태백 | suv | 4.85 | 1.95 | 1.75 | 2.85 | 1.66 | 0.38 | 1950 | 4 | 190 | 9.0 | AWD | v6 |
| `dure` | 두레 1T | truck | 5.10 | 1.74 | 1.97 | 2.60 | 1.48 | 0.31 | 1750 | 2 | 140 | 16.0 | RWD | diesel4 |
| `madi` | 마디 | van | 5.20 | 1.95 | 2.00 | 3.20 | 1.68 | 0.34 | 2050 | 2 | 160 | 13.0 | RWD | diesel4 |
| `bus` | 시내버스 | bus | 10.90 | 2.49 | 3.10 | 5.40 | 2.05 | 0.48 | 11000 | 1 | 100 | (0–60) 14 | RWD | diesel6 |
| `sori` | 소리 125 | scooter | 1.90 | 0.70 | 1.15 | 1.32 | 0 | 0.23 | 115 | 1 | 105 | (0–60) 6.5 | RWD | single |
필드: `{id, base?, name:{ko,en}, class, dims:{length,width,height,wheelbase,track,wheelRadius,wheelWidth,groundClearance}, mass, seats, doors, drive, engine, perf:{topSpeedKmh, zeroTo100, brakeG, lateralG}, livery?, roof?, wheels:4|2, spawnWeights, price}`.
차량 로컬 원점: 축거 중점 · 윤거 중앙 · **지면(타이어 바닥) 높이**. 전방 +Z.

### 9.F1 차량 아트 — 시스템 `vehicleArt`
**소유**: `tools/modelgen/vehicles/**`, `assets/models/vehicles/**`, `src/vehicles/art/**`, `dev/vehicles.html`. **의존**: 코어, 모델 파이프라인.

```ts
vehicleArt.ready: Promise<void>
vehicleArt.create(blueprintId, {color?, color2?, plate?, dirt=0, lod=0}?) → VehicleVisual
VehicleVisual = {
  root: Group,                         // 원점 = §9.F0 차량 로컬 원점
  hubs: Object3D[], wheels: Object3D[],// FL, FR, RL, RR. hub: 서스펜션(y)·조향(rotation.y), wheel: 회전(rotation.x)
  doors: Object3D[], steeringWheel?: Object3D,
  seats: [{position: Vector3, side: 'L'|'R'}], doorPoints: Vector3[],   // 로컬. doorPoints = 탑승 대기 위치
  lightPoints: {head: Vector3[], tail: Vector3[], exhaust: Vector3[], engine: Vector3},
  setLights({head, tail, brake, reverse, indL, indR, siren, interior}),   // 0..1
  setColor(color, color2?); setDirt(v); setWet(v); setLOD(level)          // 0 근 / 1 중 / 2 원
  deform(localPoint, localDir, magnitude); setBroken(part, bool); setBurnt(bool)
  dispose()
}
vehicleArt.randomPaint(rng, blueprintId) → {color, color2?}               // 현실적 분포(흰·검·회·은 위주)
```
**P0**
- 블루프린트 치수에 맞춘 **파라메트릭 차체 모델러**: 측면 실루엣·평면 테이퍼·단면 둥글기·텀블홈으로 로프트한 매끄러운 차체, 휠 아치, 필러와 유리, 범퍼, 그릴, 헤드/테일램프(렌즈 디테일), 사이드미러, 도어 핸들, 도어 분할선, 와이퍼, 번호판, 배기구, 하부. 휠(타이어 트레드 + 림 + 브레이크 디스크). 간이 실내(시트·대시보드·스티어링 휠).
- 파생: 택시(청록 도색 + 지붕 표시등), 순찰차(BPPD 도색 + 라이트바), 트럭 적재함 변형, 버스(창·문·LED 행선판).
- LOD 3단(대략 15–25k / 3–5k / 300–600 삼각형). 버텍스 AO 베이크(`_AO` 또는 color).
- 재질: 클리어코트 메탈릭 페인트(플레이크 노멀), 유리(틴트·환경 반사), 고무, 크롬, 플라스틱, HDR 발광 램프. 먼지·젖음 반응. `materials.register`.
- 번호판: 가상 번호를 캔버스 아틀라스로.
- 변형: 충돌 지점 주변 정점 변위(인스턴스별 지오메트리는 첫 손상 시 복제), 유리 파손, 전소 상태.

**P1**: 스쿠터 `sori`, 탈착 부품(범퍼·보닛), 실내 조명, 원경 교통용 인스턴싱. **P2**: 추가 파생(구급차·청소차).

**수용**: 차종별 턴테이블 콘택트 시트(스튜디오 + 주간 + 야간 라이트 온), 클로즈업, LOD 비교, 삼각형·GLB 크기 표. 차종당 3회 이상 비주얼 반복과 §3.3 대비 자기 비평.

### 9.F2 차량 역학 — 시스템 `vehicles`
**소유**: `src/vehicles/vehicles.js`, `vehicle.js`, `dynamics.js`, `tuning.js`, `tests/vehicle.*.test.mjs`, `dev/drive.html`. **의존**: vehicleArt, physics, fx, audio, env(젖음), world(표면).

```ts
vehicles.spawn(blueprintId, {position, heading, color?, plate?, persistent?}) → Vehicle
vehicles.despawn(v); vehicles.list; vehicles.byId(id); vehicles.blueprints
vehicles.nearest(pos, maxDist, filter?) → Vehicle | null
Vehicle = {
  id, blueprint, visual, body /* Rapier RigidBody */, object3d,
  position, quaternion, velocity, forward, heading,           // 물리 스텝마다 갱신되는 참조
  controls: {throttle, brake, steer, handbrake, horn, boost}, setControls(partial),
  state: {speed, speedKmh, rpm /* 0..1 */, gear, engineOn, onGround, wheelsOnGround, slip, steerAngle,
          health /* 0..1000 */, onFire, destroyed, lightsOn, sirenOn, upsideDown, inWater},
  seats: [{index, occupant, side}], driver,
  doorWorldPosition(seat, out); seatWorldTransform(seat, outPos, outQuat); setOccupant(seat, character|null)
  openDoor(seat, amount); setLights(on|'auto'); setSiren(on); setIndicators(mode); setEngine(on)
  applyDamage(amount, worldPoint?, kind?); repair(); explode(); flip()
  teleport(pos, heading); setSleeping(bool); isPlayerVehicle
}
```
**P0**
- Rapier 레이캐스트 차량(내장 컨트롤러 또는 강체 위 자체 서스펜션 — 짧게 실험하고 느낌·안정성으로 선택).
- 파워트레인(토크 커브, 자동 변속, 레브 리밋, 엔진 브레이크, 후진), 구동 방식, 속도 감응 조향, 카운터 스티어 보조, 핸드브레이크 드리프트, 안티롤, 다운포스, 범프 스톱.
- 목표(Node 테스트로 검증): 블루프린트의 0–100·최고속 ±10%, 100→0 제동 38–48 m, 정지 시 떨림 없음, 최고속 직진 안정, 0.15 m 연석 통과, 15° 경사 등판, 점프 착지 안정, 일반 선회에서 전복 없음, NaN 없음.
- 충돌: 차체 근사 컨벡스/복합 박스, CCD. 접촉력 → 손상(임펄스 비례) → `visual.deform`, 스파크 fx, `crash_*` 오디오, `vehicle:collision` 이벤트.
- 내구도: <40% 엔진 연기, <10% 화재 → 8초 뒤 폭발(`fx.explosion`) → 잔해.
- 바퀴 시각 동기, 스키드 감지 → `fx.skid` + 스키드음 + 타이어 연기. 표면별 마찰(아스팔트 1.0, 젖음 ×0.8, 모래 0.6, 잔디 0.7).
- 라이트 로직(브레이크·후진·방향지시·야간 자동 전조등·경적·사이렌), 플레이어 차량 전조등은 `env.lights.submit`(spot).
- 문·좌석, 탑승 지점 유효성(막힌 쪽이면 반대쪽).
- 주차 차량 슬립, 풀링, 티어별 상한.

**P1**: 2륜(스쿠터) 안정화 + 린, 물에 빠짐 처리, 타이어 펑크, 원거리 AI 차량 물리 단순화. **P2**: 트레일러.

**수용**: 테스트 통과. `dev/drive.html` 스크립트 주행(슬라럼·드리프트·점프) 연속 스크린샷. 20대 동시 주행 시 스텝 CPU ms.

---

### 9.G0 캐릭터 골격·클립 계약
- 키 1.75 m 기준(변형 ±8%), 발바닥 원점, 전방 +Z.
- 본: `Root > Hips > Spine > Chest > Neck > Head`, `Chest > Shoulder_L > UpperArm_L > LowerArm_L > Hand_L`(_R 동일), `Hips > UpperLeg_L > LowerLeg_L > Foot_L > Toe_L`(_R 동일).
- 부착점: `Attach_HandR`, `Attach_HandL`, `Attach_Back`, `Attach_Hip`, `Attach_Head`.
- 클립(제자리 재생, 30 fps): `idle, idle_alt, walk, jog, sprint, jump, fall, land, crouch_idle, crouch_walk, punch_r, punch_l, kick, melee_swing, aim_pistol, aim_rifle, fire_pistol, fire_rifle, reload, hit_front, hit_back, knockdown_front, knockdown_back, getup_front, getup_back, death, enter_car_l, enter_car_r, exit_car_l, exit_car_r, drive, drive_steer_l, drive_steer_r, sit_passenger, ride_scooter, phone_talk, phone_text, wave, cower, hands_up, sit_bench, lean_wall, talk_a, talk_b, flee, hold_umbrella`.
- 클립 메타(`manifest.json`): `{name, duration, loop, speed? /* 이동 클립의 m/s */, upperBody?, additive?}`.

### 9.G1 캐릭터 아트 — 시스템 `characterArt`
**소유**: `tools/modelgen/characters/**`, `assets/models/characters/**`, `src/characters/art/**`, `dev/characters.html`.

```ts
characterArt.ready
characterArt.create(appearance) → CharacterVisual
CharacterVisual = { root, bones: Record<string, Bone>, clips: Record<string, AnimationClip>, height,
                    attach(name): Object3D, setLOD(level), setAppearance(a), dispose() }
characterArt.randomAppearance(rng, kind) → appearance
        // kind: civilian | office | merchant | elder | student | tourist | dockworker | rider | cop | gang | guard
characterArt.protagonist → appearance      // 차도윤 고정 외형
```
**P0**
- 파라메트릭 인체(남/여, 체형 3종), 머리(얼굴형 파라미터, 눈·눈썹·입은 지오메트리 또는 캔버스 텍스처), 헤어 8종+, 의상(티·셔츠·후드·패딩·정장·치마/원피스·바지/반바지·신발), 직업복(별포경찰 자체 디자인, 배달 라이더 헬멧+조끼, 항만 작업복+안전모, 상인 앞치마+장화), 소품(가방·모자·마스크·안경), 피부 톤.
- 스킨 가중치는 관절에서 부드럽게(팔꿈치·무릎·어깨 붕괴 최소화). LOD 3단(≈7k / 2k / 500).
- **애니메이션 절차 생성**: 보행은 생체역학 관절각 곡선(보행 주기별 고관절·무릎·발목 굴곡, 골반 상하·좌우·회전, 팔 역위상, 척추 역회전)을 푸리에 근사로. 속도별(walk 1.4 / jog 3.2 / sprint 6.0 m/s) 주기·보폭을 맞춰 발 미끄러짐 최소화. 나머지 클립은 키 포즈 + 이징. 모든 클립은 공유 골격(`anims.glb`).
- 군중 효율: 지오메트리·재질 공유, 재질 수 최소.

**P1**: 표정 변화, 손가락 포즈, 우산 든 변형. **P2**: 머리카락·옷자락 2차 운동.

**수용**: 12인 + 주인공 콘택트 시트(정면/측면/후면), 클립별 8프레임 스트립(walk, jog, sprint, idle, drive, aim_pistol, punch_r, knockdown_front, enter_car_l). 삼각형 표. §3.4 기준의 솔직한 자기 비평.

### 9.G2 캐릭터 런타임 — 시스템 `characters`
**소유**: `src/characters/characters.js`, `character.js`, `animator.js`, `ik.js`, `tests/character.*.test.mjs`, `dev/walk.html`. **의존**: characterArt, physics, vehicles, audio, fx.

```ts
characters.create({kind, appearance?, position, heading}) → Character
characters.remove(c); characters.list; characters.byId(id)
Character = {
  id, kind, visual, object3d, position, heading, velocity,
  state,     // onfoot | falling | knocked | entering | driving | passenger | exiting | dead
  health, armor, alive, vehicle, seat,
  setMove(dirX, dirZ, mode /* 'walk'|'jog'|'sprint' */); stop(); face(heading); jump(); setCrouch(b)
  aimAt(yaw, pitch) | aimOff(); setWeaponPose(pose /* unarmed|pistol|rifle|melee */)
  play(action, {upperBody?, loop?, speed?}?) → Promise<void>      // 단발 액션
  enterVehicle(vehicle, seat, {instant?}?) → Promise<boolean>; exitVehicle({instant?}?) → Promise<boolean>
  damage(amount, {source?, point?, dir?, kind?}?); knockdown(impulse: Vector3, duration?); kill(); revive(health?)
  teleport(pos, heading); setVisible(b); lookAt(target | null)
  onGround, speed, stamina
}
```
**P0**
- 키네마틱 캡슐(r 0.3 / h 1.75) + Rapier `KinematicCharacterController`: 오토스텝 0.35, 경사 한계 45°, 지면 스냅, 중력, 점프(정점 ≈ 0.9 m), 공중 제어, 스태미나, 동적 프롭 밀기.
- 차량 충돌: 상대속도 > 3 m/s 넘어짐, > 12 m/s 치명. 낙하 피해.
- 애니메이터: 속도 기반 로코모션 블렌드(위상 동기), 회전 스무딩, 상체 레이어(조준·사격·재장전), 가산 피격 반응, 전신 액션, 넘어짐 → 기상.
- IK: 스티어링 휠/핸들에 손, 머리 시선.
- 탑승/하차 시퀀스(문 위치 정렬 → 문 열림 → 착석). `instant` 옵션.
- 성능: 거리별 갱신 주기(근 60 / 중 15 / 원 5 Hz), IK는 근거리만, 풀링.

**P1**: 경사·계단 발 IK, 낮은 벽 넘기, 수영, 차량 탈취 연출. **P2**: 관절 래그돌.

**수용(테스트)**: 걷기 속도와 클립 속도 일치(미끄러짐 < 10%), 연석·계단·경사 통과, 전력질주로 벽 관통 없음, 탑승/하차 왕복 100회 무오류. 로코모션·탑승·조준 연속 스크린샷.

### 9.P 프롭 아트 — 시스템 `propArt`
**소유**: `tools/modelgen/props/**`, `assets/models/props/**`, `assets/textures/props/**`, `src/world/propArt/**`, `dev/props.html`.

```ts
propArt.ready
propArt.get(name) → { lods: [{geometry, materials}], bounds, collider?: {shape, size, offset}, breakable?: {mass},
                      lights?: [{offset, color, intensity, radius, kind}], wind?: number, attach?: Record<string, Vector3> }
propArt.names
```
**키트(P0)**: `streetlamp_arm, streetlamp_double, lamp_ped, signal_mast`(가로형 3구 + 팔), `signal_ped, sign_speed, sign_crosswalk, sign_street, bus_shelter, bench, bin, hydrant, bollard, planter, guardrail_seg, jersey_barrier, cone, utility_pole`(변압기 변형, 전선 부착점), `vending, postbox, pojangmacha, plastic_table_set, ac_unit, water_tank, bike_rack, crate, pallet, container_20, container_40, tetrapod, tree_cherry, tree_ginkgo, tree_zelkova, tree_pine, shrub, hedge_seg, grass_tuft, weapon_pistol, weapon_smg, weapon_shotgun, weapon_rifle, weapon_bat, umbrella, phone, package_box, star_shard`.
**P1**: `gantry_crane, boat_fishing, buoy, lighthouse, ferris_wheel, parasol_beach, lifeguard_tower, rooftop_billboard_frame, pole_billboard, sat_dish, bicycle, construction_fence, rock, flowerbed, helmet, cash_bag`.
- 원점은 지면 중심. 인스턴싱 친화(프롭당 재질 1–2개, 버텍스 컬러 + AO). LOD 2–3단.
- 나무: 줄기·가지 메시 + 알파 테스트 잎 카드(캔버스로 그린 잎 아틀라스), 구형 노멀로 풍성한 음영, 바람 흔들림 가중치(버텍스 컬러 채널). 벚나무는 연분홍.
- 발광 파츠는 재질 이름 `*_emit`.

**수용**: 전 프롭 콘택트 시트(스튜디오 + 거리 맥락), 삼각형·크기 표, 나무 클로즈업/원경.

### 9.L 오디오 — 시스템 `audio`, `radio`
**소유**: `src/audio/**`, `tests/audio.*.test.mjs`, `dev/audio.html`. **의존**: 코어(settings), env, camera(리스너).

```ts
audio.unlock(); audio.context
audio.play(id, {position?, follow?, volume=1, pitch=1, loop=false, bus='sfx', maxDistance?, priority?}?) → Handle
Handle = {stop(fadeSec?), setVolume(v), setPitch(p), setPosition(v3), playing}
audio.engine(profile /* blueprint.engine + class */) → {update({rpm, throttle, speed, load}), setPosition(v3), setInterior(b), dispose()}
audio.loop(id, opts?) → {set(intensity, pitch?), setPosition(v3), stop()}      // skid, siren, rain 등
audio.ui(id); audio.duck(amount, sec); audio.setReverb(zone)
audio.ids                                                    // 사용 가능한 사운드 id 목록
radio.stations; radio.current; radio.next(); radio.prev(); radio.set(id | null); radio.volume
```
**사운드 id(P0)**: `door_open, door_close, horn_car, horn_truck, horn_scooter, crash_small, crash_big, glass_break, scrape, skid`(loop), `gun_pistol, gun_smg, gun_shotgun, gun_rifle, reload, dry_fire, punch, swing, footstep_asphalt, footstep_concrete, footstep_sand, footstep_grass, footstep_metal, footstep_water, jump, land, bodyfall, explosion, fire`(loop), `siren_police`(loop), `thunder, splash, pickup, cash, ui_click, ui_back, ui_move, ui_notify, mission_pass, mission_fail, wanted_up, wanted_clear, radio_tune`.
**P0**
- 버스 구조(master/music/sfx/ambient), 컴프레서·리미터, 생성 IR 리버브, 3D 패너 풀(티어별 보이스 상한), 거리 감쇠.
- **전부 합성**: 층을 쌓은 사실적 톤(칩튠 금지). 엔진은 실린더 수·점화 펄스·배기 포먼트 모델, 부하에 따른 음색, 변속 블립. 총성은 노이즈 버스트 + 저역 + 잔향. 충돌은 금속 모달 공명 + 노이즈.
- 앰비언스 믹서: 지구·시간·날씨별 레이어(도시 험, 원거리 교통, 항만, 파도, 바람, 비, 밤벌레, 시장 웅성임)를 크로스페이드.
- 라디오: 5개 방송국 생성형 음악(조성·코드 진행·드럼 패턴·베이스·패드·리드, 곡 구조, 믹싱, 방송국별 여러 곡 시드), 전환 시 튜닝 노이즈. 차량 탑승 중에만 재생.
- 모바일: 첫 제스처에 언락, 탭 숨김 시 서스펜드.

**P1**: 수동 도플러, 터널 리버브, 인물 비언어 발성. **P2**: 방송국 징글.

**수용**: OfflineAudioContext로 모든 id 렌더 → 무음 아님·피크 < 0 dBFS·길이 범위 테스트. 스펙트로그램 콘택트 시트를 직접 보고 음색 검토. 동시 보이스 CPU 측정.

### 9.K UI 셸 — 시스템 `hud`, `menu`, `touch`
**소유**: `src/ui/hud/**`, `src/ui/menu/**`, `src/ui/touch/**`, `src/ui/strings/**`, `css/*.css`(`fonts.css` 제외), `assets/icons/ui/**`, `dev/ui.html`.

```ts
hud.notify(textOrKey, {icon?, duration=4, kind?}?); hud.subtitle(text, {speaker?, duration?}?)
hud.setObjective(text | null); hud.setTimer(seconds | null, {label?, warnAt?}?)
hud.banner(kind, data?)        // missionPassed | missionFailed | knockedOut | arrested | district | vehicle | radio
hud.prompt(id | null, text?, key?)                  // "F 탑승" 같은 상호작용 프롬프트
hud.setVisible(b); hud.root
menu.open(screen, data?); menu.close(); menu.isOpen     // main | pause | settings | controls | stats | shop | credits
menu.shop({title, items: [{id, name, price, desc, owned?}], onBuy(id)})
touch.setLayout(layout); touch.visible
```
**P0** — DOM/CSS 기반(transform·opacity만 애니메이션, 텍스트 갱신 ≤ 20 Hz).
- 디자인 언어(§10.9). 화면: 부팅/로딩, 타이틀·메인 메뉴(라이브 3D 배경 위), 일시정지, 설정(그래픽·오디오·조작·게임·언어), 조작법(장치별), 통계, 크레딧(three.js MIT, Rapier Apache-2.0, 폰트 OFL), 배너, 알림, 자막, 목표, 타이머, 프롬프트, 무기/탄약, 체력/방탄, 돈(₩), 수배 표시, 속도계·기어·차명 팝업, 지구명 팝업, 라디오 팝업, 무기 휠, 상점 목록, 확인 대화상자.
- 이벤트 구독으로 스스로 갱신(`money:changed`, `wanted:changed`, `player:*`, `district:entered` 등). 미니맵 컨테이너(`#hud-radar`)만 제공하고 내용은 K2.
- 터치: 좌측 가상 스틱(동적 원점), 우측 시점 드래그, 문맥 버튼(도보: 달리기·점프·공격·조준·탑승·무기 / 차량: 가속·브레이크 페달·핸드브레이크·하차·경적·시점·라디오), 조향 방식 옵션(스틱/버튼/기울기), 진동, 멀티터치, safe-area, 세로 모드 안내, 전체화면 버튼, 브라우저 제스처 차단.
- 게임패드·키보드 메뉴 내비게이션(포커스 시스템).
- ko/en 문자열 전체.

**P1**: 휴대폰 UI(연락처·미션·지도), 텍스트 크기 옵션. **P2**: 색각 보정 모드.

**수용**: 모든 화면을 ko/en × 데스크톱 1280×720 / 모바일 844×390(터치 에뮬레이션)로 촬영. 넘침·잘림 없음. 복잡한 3D 배경 위에서 HUD 가독성 확인.

---

### 9.D1 지면·도로 — 시스템 `ground`
**소유**: `src/world/ground/**`, `dev/ground.html`. **의존**: city, world, env, texgen.
**P0**
- 레이어 `ground`(레벨 0/1/2): 차도, 차선(중앙 황색, 차선 백색, 버스전용 청색, 정지선, 화살표, 횡단보도, 어린이보호구역 적색), 연석(0.15 m, 모따기), 보도(보도블록 + 교차로 노란 점자블록), 중앙분리대, 대지 바닥(용도별: 주차장 구획선·광장 타일·잔디).
- 차선·표시는 z-파이팅이 **어느 거리·각도에서도 없어야** 한다(셰이더/UV 텍스처 방식 권장). 이방성 필터.
- 아스팔트 재질: GPU 베이크 골재 노멀 + 매크로 변주(패치·균열·타르 이음·기름 얼룩·맨홀). **젖음 반응**: 웅덩이 마스크, 러프니스 하강, 어두워짐, 빗방울 리플 노멀.
- 콜라이더(레벨 0): 차도·보도 슬래브(연석 단차 포함), 경사로·교량은 트라이메시. `userData.surface`.
- `world.setHeightProvider`, `world.setSurfaceProvider`.
- 고가·교량(별포대교): 상판, 난간, 교각, 접속 램프. 미리내천 호안, 항만 안벽, 순환로 가드레일.

**P1**: 별포대교 주탑·케이블(랜드마크 품질, 야간 조명 발광), 과속방지턱, 노면 낙엽/꽃잎 데칼. **P2**: 터널.
**수용**: 탑다운·거리 시점 스크린샷(주/야/우천), 원거리 사각 z-파이팅 점검, 타일당 드로우콜 ≤ 3, 박스 차로 연석·램프 주행 테스트.

### 9.D2 지형·물·프롭 배치 — 시스템 `terrain`, `props`
**소유**: `src/world/terrain/**`, `src/world/props/**`, `dev/world.html`. **의존**: city, world, propArt, env, fx, physics.
```ts
terrain.waterHeightAt(x, z, t?): number
props.knock(instanceRef, impulse)          // 차량 충돌 시 동적 전환
```
**P0**
- 지형: 해변 모래(물가 젖은 띠), 해저, 방파제 기초, 원경 언덕(숲 셰이더). 바다: 게르스트너 파(근경 변위) + 스크롤 노멀, 프레넬 하늘 반사, 태양 글리터, 깊이 기반 색·해안 포말, 비 리플. 미리내천 수면.
- 프롭: CityData 배치 → 타일별 `InstancedMesh`(프롭 종류별), 레벨별 LOD/생략, 근거리만 그림자, 나무 바람(`materials.patch` + `uWind`).
- 가로등: 발광 헤드(`uCityLights`, 램프별 점등 시차), 글로우 스프라이트, **바닥 라이트 풀 데칼**(가산, 방사 감쇠), 젖었을 때 **반사 스트릭**(발광원 아래 세로로 늘어난 가산 쿼드), 가까운 N개를 `env.lights.submit`.
- 신호등: `city.signalState`대로 렌즈 발광, 보행 신호.
- 전선: 전봇대 사이 현수선. 정적 프롭 콜라이더(근거리).
- 동적 프롭: 차량이 충분한 임펄스로 치면 인스턴스를 숨기고 풀의 동적 바디로 대체.

**P1**: 벚꽃잎 낙하, 소화전 물기둥, 항만 대형 프롭 배치, 해변 소품. **P2**: 갈매기 무리.
**수용**: 해변 정오·항만 황혼·야간 가로(건조/젖음)·가로수길·바다 근/원경 스크린샷. 인스턴싱 확인(드로우콜), 타일 스트리밍 슬라이스 < 8 ms.

### 9.E 건물 — 시스템 `buildings`
**소유**: `src/buildings/**`, `dev/buildings.html`. **의존**: city, world, env, texgen.
**P0**
- CityData 건물 스펙 → 타일·레벨별 지오메트리, 재질별 병합(레벨 0에서 타일당 드로우콜 ≤ 4).
- **파사드 셰이더**(표준 재질 패치 또는 조명 청크를 쓰는 자체 재질): UV 공간 절차적 창호 격자(건물별 파라미터는 버텍스 어트리뷰트), **인테리어 매핑**(방 상자 해석적 교차, 벽·천장·바닥 색, 커튼/블라인드, 가구 실루엣), 야간 방별 점등(해시, 색온도 다양, 드문 TV 깜빡임), 유리 환경 반사, 창틀·창대 음영, 벽 재질(미장·콘크리트·타일·벽돌·금속 패널·커튼월), 풍화(창대 아래 빗물 자국, 지면·옥상부 때), 분석적 AA + 거리 페이드(모아레 금지), HDR 발광.
- 매스 다양성: 포디움+타워, 셋백, L/U자, 모서리 처리, 판상형 아파트(발코니 열·계단실·측벽 대형 동 번호), 상가주택(1층 점포 유리 + 간판 띠 + 어닝), 옥상(파라펫·계단실·물탱크·실외기·안테나·초록 방수 도장), 창고(골강판·셔터), 공장(톱날 지붕·굴뚝), 주차 건물, 주유소 캐노피, 편의점.
- 20종 이상의 파사드 스타일, 현실적 저채도 팔레트.
- LOD: 0 풀 / 1 단순 매스 + 인테리어 매핑 없는 파사드 / 2 원경 섹터 메시(섹터당 1 드로우콜, 타일 가시성 텍스처로 근·중경 타일과 중복 방지, 야간 창 불빛 포함 → 스카이라인).
- 콜라이더(레벨 0): 풋프린트 프리즘. 출입구, 야간 로비 불빛.

**P1**: 발코니·실외기·배관 인스턴스 디테일, 공사 중 건물, 옥상 광고판 프레임. **P2**: 진입 가능한 실내.
**수용**: 중앙동 정오/황혼/밤, 옛골 거리 시점, 가온 아파트, 만에서 본 스카이라인. 근접 인테리어 매핑 패럴랙스. 타일당 삼각형·드로우콜 표, 스트리밍 히치 없음, 팝핑 최소.

### 9.E2 랜드마크·간판 — 시스템 `landmarks`
**소유**: `src/landmarks/**`. **의존**: city, world, buildings(재질 재사용), propArt, texgen.
**P0**: 별포타워, 미리내 아레나, 중앙역, 시청, 새벽어시장, 쌍둥이 등대, 별바퀴(회전). **간판 시스템**: 세로 돌출 간판 스택·채널 문자·라이트박스·옥상 광고판·LED 전광판(애니메이션 셰이더)·어닝·현수막. 캔버스 아틀라스(가상 브랜드, 한글/영문), 야간 발광 + 깜빡임, 옛골·상업가에 고밀도("간판 숲"). `world.lightSources`에 등록.
**수용**: 랜드마크별 주/야 스크린샷, 옛골 야간 간판 거리, 드로우콜 예산.

### 9.H1 교통 — 시스템 `traffic`
**소유**: `src/ai/traffic.js`, `driver.js`, `parked.js`, `tests/traffic.*.test.mjs`. **의존**: city, vehicles, characters, physics.
```ts
traffic.setEnabled(b); traffic.density; traffic.vehicles
traffic.createDriver(vehicle, {profile /* civil|taxi|bus|aggressive|police|mission */}?) → Driver
Driver = { wander(), goTo(pos) → Promise<boolean>, followRoute(route), follow(target, dist), chase(target, {aggression}?),
           flee(from), stop(), park(spot), state, dispose() }
traffic.panic(position, radius); traffic.clearArea(position, radius)
```
**P0**: 플레이어 주변 링 스폰/디스폰(시야 밖), 밀도(티어·시간대·지구·도로 등급), 지구별 차종 믹스, 주차 차량. 운전 AI: 순수 추종 조향, IDM 종방향 제어(차로 점유 맵 + 전방 센서), 신호·정지선 준수, 커넥터 상충표 기반 교차로 양보(출구가 막히면 진입 금지 → 그리드락 방지), 속도 편차, 끼임 탈출(후진), 충돌 반응. 운전자 캐릭터 착석. 스태거 갱신(결정 10–20 Hz).
**P1**: 차로 변경·추월, 버스 노선·정류장, 사이렌 양보, 총성에 도주/하차. **P2**: 우회전 신호 대기 규칙.
**수용(헤드리스 시뮬레이션 5분, 20대)**: 교착 없음(평균 속도 기준), 신호 위반 극소, 차로 이탈 오차 p95 < 0.6 m, 충돌 수 임계 이하, 스텝 CPU ms.

### 9.H2 보행자 — 시스템 `peds`
**소유**: `src/ai/peds.js`, `pedBrain.js`, `tests/peds.*.test.mjs`. **의존**: city, characters, characterArt, physics.
```ts
peds.setEnabled(b); peds.density; peds.list
peds.spawn({kind, appearance?, position, heading?, behavior, weapon?, faction?}) → NPC
NPC = { character, behavior, setBehavior(name, opts?), onDeath(fn), remove() }
peds.registerBehavior(name, factory(npc, opts) → {update(dt), dispose?()})
peds.panic(position, radius, cause)
```
**P0**: 보행 그래프 위 스폰/디스폰(지구·시간·날씨별 밀도와 kind 분포), 보도 보행, 국부 회피, 횡단보도 신호 대기, POI 유휴 행동(벤치·통화·대화·구경·정류장 대기), 반응(충돌 시 쳐다봄, 경적에 놀람, 다가오는 차 회피, 총성·폭력에 도주/웅크림), 차량에 치임. 원거리 보행자는 그래프 위 키네마틱 이동으로 단순화.
**P1**: 비 올 때 우산, 목격자 신고(`crime` 발생), 조깅·낚시 등 활동. **P2**: 군중 이벤트.
**수용(5분 시뮬레이션)**: 차도 체류 비율 < 5%, 뭉침 교착 없음, 도주 반응 동작, 신호 준수 ≥ 90%.

### 9.H3 경찰·수배 — 시스템 `police`
**소유**: `src/ai/police.js`, `wanted.js`, `combatant.js`, `tests/police.*.test.mjs`. **의존**: traffic(Driver), peds, weapons, city, vehicles, characters, minimap.
```ts
police.wanted: {level /* 0..5 */, heat, searching, lastKnown, seen}
police.reportCrime(type, position, opts?); police.setWanted(level); police.clear(); police.setEnabled(b); police.lock(level | null)
```
**P0**: §10.4의 수배 규칙. 순찰차 출동(시야 밖 차로 스폰), 추격(`Driver.chase`), 하차 후 도보 교전(`combatant`: 엄폐 흉내·점사·거리/단계별 명중률), 1단계 체포 시도, 3단계 이상 도로 차단. 체포/기절 흐름(§10.6). 평시 순찰. `combatant` 행동을 `peds.registerBehavior('hostile'|'guard'|'cop')`로 등록(미션의 적대 NPC도 사용).
**P1**: 4단계 전술 차량, 스파이크 스트립. **P2**: 탐조등 헬기.
**수용**: 스크립트 시나리오(범죄 → 단계 상승 → 도주 → 수색 → 해제 / 정지 → 체포) 테스트 통과.

### 9.I 플레이어·무기 — 시스템 `player`, `weapons`
**소유**: `src/game/player/**`, `src/game/weapons/**`, `tests/player.*.test.mjs`, `dev/player.html`. **의존**: characters, vehicles, camera, input, physics, fx, audio, hud.
```ts
player.character; player.vehicle; player.inVehicle; player.position; player.heading; player.velocity
player.setControl(b); player.teleport(pos, heading); player.warpIntoVehicle(v, seat=0); player.leaveVehicle(instant?)
player.interactable → {type, target, prompt} | null
weapons.defs; weapons.give(character, id, ammo?); weapons.equip(character, id); weapons.current(character)
weapons.fire(character, origin, dir) → boolean; weapons.reload(character); weapons.inventory(character)
weapons.hitscan(origin, dir, range, shooter) → hit | null
```
**P0**
- 도보: 카메라 기준 이동, 달리기(스태미나), 점프, 탑승/하차(가장 가까운 문, 운전자가 있으면 탈취 → `crime`), 주행 중 하차(구르기 + 피해), 뒤집힌 차 바로 세우기, 상호작용(상점·수집품·미션 마커).
- 차량: 스로틀/브레이크/후진 전환, 장치별 조향 스무딩(키보드 램프, 아날로그 직결), 핸드브레이크, 경적, 전조등, 라디오, 뒤 보기.
- 무기(§10.5): 조준(어깨 너머), 패드·터치용 소프트 록온, 반동·탄퍼짐, 히트스캔, 거리 감쇠, 머리 배율, 예광탄·총구 화염·피탄 fx·데칼·사운드, 재장전, 근접 3연타, 차량 피해(엔진·유리·타이어).
- 피해원(총·차량·낙하·화재·폭발·익수) → 체력/방탄 → `player:died`. 범죄 이벤트 발행.
**P1**: 낮은 벽 넘기, 차량 내 사격, 무기 휠 연동. **P2**: 엄폐.
**수용**: `__bp.input` + `step` 스크립트(차까지 걷기 → 탑승 → 주행 → 하차 → 표적 사격) 통과.

### 9.J 카메라 — 시스템 `camera`
**소유**: `src/game/camera/**`, `dev/camera.html`. **의존**: player, physics, world, gfx, input.
```ts
camera.mode; camera.setMode(m); camera.cycleView()      // foot | vehicle | aim | first | hood | cinematic | photo | cutscene | free | menu
camera.yaw; camera.pitch; camera.forward; camera.right  // 수평 투영 벡터(이동 기준)
camera.shake(amplitude, duration, freq?); camera.punch(dir, amount); camera.setFovBias(deg)
camera.aimRay(outOrigin, outDir)
camera.cutscene.play(shots: [{position, lookAt, fov?, duration, ease?}]) → Promise; camera.cutscene.stop(); camera.cutscene.active
camera.override(pose | null)                            // __bp.camera
```
**P0**: 도보 3인칭 궤도(구체 캐스트 충돌 회피), 조준 어깨 시점, 차량 추적 캠(임계 감쇠 스프링, 속도 FOV +12°, 선회 룩어헤드, 입력 없으면 자동 정렬, 충격·착지 셰이크), 뒤 보기, 1인칭/보닛, 컷신 숏 플레이어(레터박스), 포토 모드 자유 비행(롤·FOV·DOF 초점 → `gfx.fx`), 메뉴 배경 드론 궤도. `world.setFocus`, `uCameraPos` 갱신. 터치/패드 감도 곡선, Y 반전.
**P1**: 시네마틱 캠(랜덤 컷), 근접 물체 페이드, 조준 보조 감속.
**수용**: 벽 안으로 들어가지 않음(장애물 주변 프로브 테스트), NaN 없음, 스크립트 주행에서 떨림(jerk) 임계 이하.

### 9.K2 미니맵·지도·마커 — 시스템 `minimap`
**소유**: `src/ui/minimap/**`. **의존**: city, hud, player, police, camera.
```ts
minimap.blips.add({id?, type, position? | target?, color?, label?, route?, flash?, group?}) → id
minimap.blips.remove(id); minimap.blips.clear(group?)
minimap.setWaypoint(x, z) | minimap.setWaypoint(null); minimap.waypoint
minimap.addMarker({position, type /* ring | beam | checkpoint | icon */, color?, radius?, icon?}) → {remove(), setPosition(v)}
minimap.openMap(); minimap.closeMap()
```
**P0**: CityData로 지도 사전 렌더(도로 등급별, 물, 공원, 건물 풋프린트, 지구명), 회전 레이더(가장자리 클램프 블립, 북쪽 표시), GPS 경로(`city.route`), 수배 수색 표시, 전체 지도 화면(팬/줌 — 마우스·터치·패드, 범례, 웨이포인트 지정), 월드 공간 마커(인스턴스 메시, 깊이 페이드).
**P1**: 도로 위 3D 경로 유도 화살표. **수용**: 레이더·지도 스크린샷(ko/en, 데스크톱/모바일), 경로가 실제 차로를 따름.

### 9.V 이펙트 — 시스템 `fx`
**소유**: `src/fx/**`, `dev/fx.html`. **의존**: gfx(depthTexture), env, physics.
```ts
fx.emit(type, position, {velocity?, normal?, scale?, color?, count?, intensity?}?)
   // tireSmoke dust sparks muzzle impactConcrete impactMetal impactBody glass explosion fire smokeDark exhaust splash wake petals steam debris tracer
fx.emitter(type, parent, localPos) → {setRate(r), stop()}
fx.skid.add(key, position, normal, width, intensity); fx.skid.end(key)
fx.decal(type, position, normal, size, rotation?)
fx.explosion(position, {radius=6, damage=400, owner?}?)       // 시각 + 물리 임펄스 + fx:explosion 이벤트
```
**P0**: 풀링된 인스턴스 빌보드 파티클(절차 생성 스프라이트 아틀라스, 소프트 파티클, 태양·환경광 반영, 가산/프리멀티플라이), 티어별 예산. 스키드 마크 리본(링 버퍼), 데칼 링 버퍼, 총구 화염·예광탄·피탄, 엔진 연기/화재 에미터, 폭발(섬광 → `env.lights.submit`, 화염구, 연기 기둥, 스파크, 파편, 그을음 데칼, 셰이크, 임펄스). 인체 피격은 작은 먼지 퍼프만(고어 없음).
**P1**: 벚꽃잎, 맨홀·노점 증기, 물 튐/항적. **수용**: 이펙트별 주/야 스크린샷, 파티클 1만 개 부하, 누수 없음.

### 9.M1 미션·스토리 — 시스템 `missions`
**소유**: `src/game/missions/**`, `src/game/story/**`. **의존**: 전 시스템.
```ts
missions.register(def); missions.list; missions.status(id)     // locked | available | active | passed
missions.active; missions.start(id); missions.fail(reasonKey); missions.abort()
```
미션 정의는 비동기 제너레이터 스크립트 + 헬퍼(`goTo`, `until`, `dialogue`, `spawnVehicle`, `spawnNpc`, `timer`, `checkpoint`, `cutscene`, `objective`, `failIf`). 체크포인트 재시작. §10.7의 10개 스토리 미션(P0는 1–6, P1은 7–10).
### 9.M2 경제·활동 — 시스템 `economy`, `activities`
**소유**: `src/game/economy/**`, `src/game/activities/**`.
```ts
economy.money; economy.add(amount, reason); economy.spend(amount, reason) → boolean; economy.owned
activities.list; activities.start(id); activities.active
```
상점(카센터 수리·도색·수배 해제, 무기상, 편의점 회복), 리스폰(병원·경찰서, 벌금), 수집품(별 조각), 사이드 활동(배달·택시·대리운전·레이스·타임 트라이얼·스턴트 점프·포토 스팟), 통계, 세이브 프로바이더.
### 9.INT 통합
메뉴 → 플레이 흐름, 새 게임/이어하기, 세이브/로드, 로딩 프리웜(셰이더 컴파일), 인트로, 서비스 워커(네트워크 우선), 티어별 예산 점검, 시스템 간 불일치 수정. 코어 수정 권한 보유.

---

# Part III — 게임 디자인 상세

## 10. 게임 디자인

### 10.1 핵심 루프와 기둥
1. **도시가 주인공**: 목적 없이 돌아다녀도 볼 것이 있다(시간·날씨·지구마다 다른 표정).
2. **운전의 손맛**: 쉬운 조작 + 약간의 무게감. 차종마다 성격이 다르다.
3. **선택의 결과**: 사고·폭력에는 수배가 따라온다. 도망칠지, 차를 바꿀지, 도색소로 갈지.
4. **생활 밀착 미션**: 배달, 대리운전, 회수 같은 현실적인 일감에서 큰 사건으로.

### 10.2 시작 상태
새 게임: 08:30 맑음, 옛골 옥탑방(안가) **건물 출입구 앞 보도**(`spawn.player`)에서 시작(옥상은 인트로 컷신 숏으로만 — 건물은 속이 찬 프리즘이라 내려올 수 없다). 건물 앞에 경차 `bom`이 주차돼 있다. 소지금 ₩150,000. 미션 1 자동 시작. 조작 안내는 문맥 프롬프트로 처음 한 번씩. 흐름의 담당·순서는 §13.13.

### 10.3 조작 보조
- 키보드 조향은 속도 감응 램프. 패드·터치는 아날로그.
- 터치/패드: 소프트 록온(시야 원뿔 안의 가장 가까운 적대 대상), 터치는 탑승 버튼이 근처 차량이 있을 때만 표시.
- 차량이 뒤집히면 3초 뒤 `interact`로 바로 세우기.
- 자동 전조등(야간), 자동 시점 정렬.

### 10.4 수배 시스템
범죄는 **경찰이 직접 보거나 목격자가 신고했을 때만** 열(heat)이 된다.
| 범죄 | heat | | 범죄 | heat |
|---|---|---|---|---|
| reckless(난폭 운전·신호 위반 목격) | 5 | | shotFired | 30 |
| propertyDamage | 5 | | carjack | 35 |
| hitAndRun | 20 | | murder | 80 |
| vehicleTheft | 25 | | copAssault | 120 |
| assault | 30 | | copMurder | 250 |

| 단계 | heat | 대응 | 미목격 해제 시간 |
|---|---|---|---|
| 1 | 30 | 순찰차 1대(2인). 체포 시도, 비살상 | 25 s |
| 2 | 90 | 순찰차 2대. 플레이어가 무장·폭력 시 권총 | 45 s |
| 3 | 200 | 3–4대. 들이받기, 산탄총, 도로 차단 | 70 s |
| 4 | 380 | 전술 SUV 추가(기관단총) | 100 s |
| 5 | 600 | 최대 공세(+P2 탐조등 헬기) | 140 s |
- 시야: 도보 경찰 80 m·120° 원뿔, 차량 100 m, 차폐는 물리 레이캐스트.
- 시야를 벗어나면 `searching`: 마지막 목격 지점 중심의 수색 원이 커지고, 미니맵에 표시된다. 해제 시간 동안 다시 목격되지 않으면 0단계.
- 목격되지 않은 상태에서 **차를 바꾸거나 카센터에서 도색**하면 즉시 해제.
- 체포: 1–2단계에서 플레이어가 도보로 정지(또는 차량 5 km/h 미만)한 채 경찰이 2.5 m 안에 2.5초 있으면 체포.

### 10.5 무기
| id | 이름 | 유형 | 피해 | 연사(rpm) | 탄창 | 최대 예비 | 사거리 | 탄퍼짐(°) | 재장전(s) | 가격(₩) |
|---|---|---|---|---|---|---|---|---|---|---|
| `fists` | 맨손 | melee | 12 | — | — | — | 1.6 | — | — | — |
| `bat` | 방망이 | melee | 30 | — | — | — | 2.0 | — | — | 30,000 |
| `pistol` | 권총 | pistol | 22 | 300(반자동) | 12 | 120 | 60 | 1.2 | 1.4 | 350,000 |
| `smg` | 기관단총 | smg | 16 | 780 | 30 | 300 | 50 | 2.4 | 2.0 | 900,000 |
| `shotgun` | 산탄총 | shotgun | 9 × 8발 | 70 | 6 | 48 | 25 | 6.0 | 0.55/발 | 1,200,000 |
| `rifle` | 소총 | rifle | 30 | 600 | 30 | 240 | 120 | 1.0 | 2.3 | 2,400,000 |
- 플레이어 체력 100(8초간 피해가 없으면 40까지 회복), 방탄 0–100(조끼 ₩250,000). 민간인 100, 경찰 150.
- 머리 배율 ×2.5. 거리 감쇠는 사거리의 50%부터 선형으로 0.5배까지.

### 10.6 기절·체포·리스폰
- 체력 0: 슬로모션(time.scale 0.3) → 화면이 차가운 색으로 가라앉으며 "의식 불명" 배너 → 가장 가까운 병원 앞에서 6시간 뒤 리스폰. 병원비 = 소지금의 5%(최대 ₩500,000).
- 체포: "체포됨" 배너 → 가장 가까운 경찰서 앞. 벌금 8%(최대 ₩800,000), 탄약 몰수.
- 진행 중 미션은 실패 처리(체크포인트 재시작 제안).
- 누가 무엇을 하는지(player → 이벤트 → economy가 전 과정 수행)는 §13.12.

### 10.7 스토리 미션 (전부 오리지널)
| # | 제목 | 의뢰 | 개요 | 가르치는 것 | 보상 |
|---|---|---|---|---|---|
| 1 | 첫 콜 | 서 사장 | 옥탑방에서 나와 배달 3건(시간 제한) | 이동·운전·주차·GPS | ₩800,000 |
| 2 | 대리 부르셨어요? | 서 사장 | 취객의 고급 세단을 흠집 없이 은모래 호텔까지 | 섬세한 운전(손상 감점) | ₩1,200,000 |
| 3 | 회수 | 서 사장 | 연체된 나래 GT를 직접 회수 → 수배 따돌리고 카센터로 | 차량 탈취·수배·도색 | ₩1,800,000 |
| 4 | 어시장의 새벽 | 곽 경위 | 새벽어시장에서 냉동 밴을 들키지 않게 미행 → 항만 창고 | 미행(거리 유지 게이지) | ₩2,000,000 |
| 5 | 야간 경주 | 지오 | 해안순환로 스트리트 레이스에서 입상해 정보원의 신뢰 얻기 | 레이스·체크포인트 | ₩2,500,000 |
| 6 | 컨테이너 4071 | 곽 경위 | 야간 컨테이너 야드 잠입, 장부 촬영(포토 모드 활용), 탈출 | 도보 잠입·전투 | ₩3,000,000 |
| 7 | 빗속의 추격 | 곽 경위 | 폭우 속 증인 호송, 추격 차량 따돌리기 | 호위·날씨 주행 | ₩3,500,000 |
| 8 | 별포대교 | 지오 | 대교 위 현금수송 밴을 세워 장부 원본 확보 | 차량 전투 | ₩4,000,000 |
| 9 | 정전 | 지오 | 변전소 조작으로 중앙동 일부가 암전된 사이 한별타워 침투조 운송(타임 어택) | 연출·시간 압박 | ₩5,000,000 |
| 10 | 노을 없는 밤 | — | 항만에서 도주하는 한 상무 추격. 증거를 경찰에 넘길지 언론에 넘길지 선택 | 피날레 | ₩6,000,000 |
대사는 자막(화자 표시) + 컷신 숏. 음성 없음. 각 미션은 실패 조건과 체크포인트를 가진다.

### 10.8 사이드 활동·경제
- **배달**: 픽업 → 시간 내 배송. 건당 ₩25,000–60,000(시간 보너스).
- **택시**(별포택시 탑승 중 시작): 기본 ₩4,800 + km당 ₩1,300 + 승차감 팁.
- **대리운전**: 손님 차를 목적지까지. ₩40,000–120,000에서 손상만큼 차감.
- **스트리트 레이스** 6코스(야간), **타임 트라이얼**, **스턴트 점프** 12, **포토 스팟** 15, **별 조각** 50개(개당 ₩50,000, 10개마다 보너스).
- 지출: 수리 ₩80,000, 도색 ₩150,000(미목격 시 수배 해제), 편의점 회복 ₩3,000–8,000, 무기·탄약, 방탄 조끼.
- 서사상 목표: 빚 ₩38,000,000 상환(통계 화면에 진행률).

### 10.9 UI 디자인 언어 (자체 디자인)
- 서체: 제목·배너 **Black Han Sans**, HUD 숫자·라벨 **Do Hyeon**, 본문은 시스템 산세리프(`-apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif`).
- 모티프: 도로 표지의 셰브론. 12° 사선으로 잘린 모서리, 얇은 청록 라인, 선택·활성은 호박색.
- 판(plate): 남색 `#0B1220` 78% 불투명 + 1 px 내부 하이라이트, 반경 4 px.
- HUD 배치: 레이더 좌하단(둥근 사각형), 그 아래 체력/방탄 얇은 바 · 우상단 소지금(₩) → 수배 표시(셰브론 핍 5개, 활성 시 산호/청색 교대 점멸) → 무기·탄약 · 차량 탑승 시 우하단 속도계(디지털 km/h + 기어 + 얇은 rpm 호) · 좌상단 목표 → 알림 스택 · 하단 중앙 자막 판 · 그 위 상호작용 프롬프트.
- 배너: "임무 완료"(청록 스윕 + 보상 카운트업), "임무 실패"(산호), "의식 불명", "체포됨". 가로 라이트 스윕 + 셰브론. 다른 게임의 서체·색·연출을 흉내 내지 않는다.
- 메인 메뉴: 큰 "별포"(Black Han Sans) + 자간 넓힌 "BYEOLPO" + 청록 밑줄. 좌하단 메뉴 목록. 배경은 황혼의 도시를 도는 느린 드론 숏.
- 모션: 150–250 ms ease-out. 튀는 애니메이션 금지. 모바일 터치 타깃 ≥ 44 px.

### 10.10 라디오 (전부 생성형 오리지널)
| 방송국 | BPM | 성격 |
|---|---|---|
| BP 시티 FM | 100–112 | maj7/min9 코드, 슬랩풍 신스 베이스, 플럭 기타(Karplus-Strong), FM 일렉 피아노, 게이트 리버브 스네어, 브라스 스탭 |
| 항구 라운지 | 72–86 | 스윙 하이햇, 바이닐 노이즈, 로즈풍 FM, 부드러운 킥, 테이프 워블 |
| 야광 클럽 라디오 | 122–128 | 포온더플로어, 사이드체인 패드, 애시드/플럭 라인, 필터 스윕 |
| 새벽 앰비언트 | — | 드럼 없음, 진화하는 패드, 느린 아르페지오, 바다 노이즈 |
| 뽕 드라이브 | 140–150 | 2비트 리듬, 비브라토 신스 리드(단조 펜타토닉), 아코디언풍 패드 |
멜로디·진행은 시드 기반으로 새로 생성한다(기존 곡 인용 금지).

### 10.11 시간·날씨
- 하루 = 실시간 48분. 일출 ≈ 05:25, 일몰 ≈ 19:20. `cityLights`는 태양 고도 +2° → −4° 구간에서 0 → 1.
- 자동 날씨: 6–14 게임 시간마다 전이. 확률 — 맑음 40 / 구름 조금 22 / 흐림 12 / 이슬비 6 / 비 10 / 뇌우 4 / 안개 6(안개는 03–08시만).
- 날씨는 플레이에 영향: 젖은 노면 마찰 ×0.8, 비 올 때 보행자 감소·우산, 안개 시 가시거리.

### 10.12 저장
자동 저장: 미션 완료, 안가 취침, 안전할 때(비수배·비미션) 5분마다. 프로바이더: player(위치·체력·무기), economy, missions, activities, env(시간·날씨), vehicles(보유 차량). 설정은 별도 키. 등록 주체·새 게임/이어하기 수명주기는 §13.13.

---

## 11. 완료 정의 (v1)

1. 부팅 → 메인 메뉴 → 새 게임 → 플레이까지 오류 없이 진행(티어별 로딩 예산 내).
2. 10분 자유 주행 테스트에서 `__bp.errors` 0: 도보, 차량 3종 이상 주행, 낮/밤·날씨 전환, 교통·보행자 활동, 수배 1–3단계 추격, 기절/체포/리스폰.
3. 스토리 미션 1–6 완주 가능.
4. 모바일 터치로 전 기능 조작 가능. low 티어 예산 준수.
5. §3.2 룩 타깃 6장면이 비주얼 리뷰를 통과.
6. 세이브/로드 왕복.
7. 문서(`docs/`)와 코드의 계약 일치.

## 12. 스트레치 (v1 이후)
탐조등 헬기, 보트·제트스키, 달오름 언덕 경사 지구, 진입 가능한 실내(편의점·카센터·옥탑방), 관절 래그돌, 평면 반사(젖은 노면), TAA, 볼류메트릭 라이트 샤프트, 차량 튜닝, 스토리 미션 7–10의 선택 분기 엔딩 연출, 포토 모드 필터·프레임.

---

# Part IV — 계약 보강 v1.1 (전원 필독 · 앞 내용과 충돌하면 이 절이 우선)

스펙 리뷰에서 나온 결함(담당 중복·누락, 부호·단위 불일치, 불가능한 시작 조건 등)을 정리한 확정 규칙이다.

## 13. 보강 규칙

### 13.1 시스템 엔트리 경로 (매니페스트는 이 경로만 사용)
`gfx` src/render/gfx.js · `audio` src/audio/audio.js · `radio` src/audio/radio.js · `env` src/env/env.js · `fx` src/fx/fx.js · `propArt` src/world/propArt/propArt.js · `vehicleArt` src/vehicles/art/vehicleArt.js · `characterArt` src/characters/art/characterArt.js · `city` src/city/city.js · `world` src/world/world.js · `ground` src/world/ground/ground.js · `terrain` src/world/terrain/terrain.js · `props` src/world/props/props.js · `buildings` src/buildings/buildings.js · `landmarks` src/landmarks/landmarks.js · `vehicles` src/vehicles/vehicles.js · `characters` src/characters/characters.js · `traffic` src/ai/traffic.js · `peds` src/ai/peds.js · `police` src/ai/police.js · `player` src/game/player/player.js · `weapons` src/game/weapons/weapons.js · `camera` src/game/camera/camera.js · `economy` src/game/economy/economy.js · `missions` src/game/missions/missions.js · `activities` src/game/activities/activities.js · `hud` src/ui/hud/hud.js · `minimap` src/ui/minimap/minimap.js · `menu` src/ui/menu/menu.js · `touch` src/ui/touch/touch.js · **`flow` src/game/flow/flow.js**(신규, init 순서 맨 끝).
- 파일명이 틀리면 조용히 스텁이 로드된다. 모든 WP는 최종 보고에 **"`__bp.fallbacks`에 내 시스템이 없음"**을 확인해 적는다.

### 13.2 로더·수명주기
- 순서: ① 모든 모듈 import + `create(ctx)`(이 시점에 `ctx.sys` 전체가 채워짐) → ② 매니페스트 순서로 `await init()`. 실패하면 `ctx.sys[name]`을 스텁 인스턴스로 교체하고 스텁을 init → ③ `world.ready` → ④ 매니페스트 순서로 `start()`.
- 교체 가능성 때문에 `ctx.sys.X` 참조는 **`start()` 이후에만** 변수에 보관한다. init에서는 §6.2 허용 목록의 등록 호출과, 매니페스트상 앞선 시스템의 읽기 전용 조회(`city.data`·질의, `propArt.get`, `env.envMap`)만 한다.
- 레이어 `build` 예외는 타일 매니저가 잡는다: `__bp.errors`에 `{sys: <레이어>, phase: 'build'}` 기록 후 빈 결과로 완료 처리(`world.ready`는 반드시 resolve). 연속 3개 타일 실패 시 그 레이어를 끈다.
- ctx에 `mathx`, `rng`, `shaderlib`도 포함된다. 순수 JS 모듈은 `src/core/mathx.js`·`rng.js`를 직접 import해도 된다.

### 13.3 시간·프레임 단계
- `time.realDt` = 클램프된 벽시계 dt. `time.dt` = 시뮬레이션 대상 모드에서 `realDt × time.scale`, paused/photo/boot에서 0. `update(dt)`·`lateUpdate(dt)`의 인자는 `time.dt`.
- 게임플레이·AI·env·타이머는 인자 dt와 `ctx.time.sim`만 쓴다. **게임플레이 코드에서 `setTimeout`·`setInterval`·`Date.now`·`performance.now`로 기다리지 않는다.** hud·menu·touch·minimap·camera·gfx·오디오 페이드만 `time.realDt`.
- 게임플레이 Promise는 `fixedUpdate`/`update` 훅 안에서만 resolve한다.
- 물리 바디의 보간 렌더 변환은 `update`에서 object3d에 쓴다. `lateUpdate`는 카메라 의존 작업(LOD·컬링·빌보드·시선 IK)만.
- `env.lights.submit`은 fixedUpdate/postPhysics/update에서만 호출. env가 `lateUpdate`에서 소비한다.
- `world.lightSources`는 타일 매니저가 레이어의 `Built.lights`(레벨 0·1)로만 채운다. 유일한 소비자는 `props`(가까운 N개를 submit). 건물·간판은 `Built.lights` 반환만 한다.

### 13.4 자동화·헤드리스 테스트
- `__bp.step(seconds, opts) → Promise<void>`. 스텝마다 `input.update → fixedUpdate → physics.step → postPhysics → update(1/60) → lateUpdate(1/60) → scheduler.run`(렌더만 생략)하고, 스텝 사이에 매크로태스크를 한 번 양보해(MessageChannel) Promise 후속 처리가 끝나게 한다. 도구와 테스트는 반드시 `await`.
- `__bp.teleport(...) → Promise<void>`: 발밑 콜라이더가 준비될 때까지 플레이어를 고정했다가 resolve.
- `world.collidersReadyAt(x, z): boolean`. vehicles·characters는 false인 위치의 바디를 고정하고 true가 되면 재개한다.
- **`src/core/headless.js`**: `createHeadlessCtx({only?, seed?}) → ctx` — DOM·WebGL 없이 events·physics·scheduler·rng·mathx·world와 스텁으로 부팅, `ctx.step(sec)`은 `__bp.step`과 같은 순서. 그래서 `src/core/**`·`src/_stubs/**`는 모듈 최상위와 init에서 `window`/`document`에 무방비로 접근하지 않는다. 물리·AI·게임플레이 WP의 Node 테스트는 이 ctx를 쓴다(브라우저보다 훨씬 빠르다). 렌더 검증만 `shot.mjs`.

### 13.5 부호·단위 (§6.1 보충)
- `controls.throttle ∈ [−1, 1]`(음수 = 후진 구동), `brake ∈ [0, 1]`은 제동만. "정지 상태에서 브레이크 유지 = 후진" 변환은 **호출자(player)**가 한다. AI는 음수 throttle을 직접 준다. `state.gear`: −1 / 0 / 1..n.
- `state.steerAngle`(rad)은 heading과 같은 부호(+ = 좌). yaw는 heading 규약, pitch는 + = 위.
- `input.look`은 **rad 단위 프레임 증분**(입력 계층이 마우스·스틱·터치를 변환). x + = 우(yaw 감소), y + = 아래. `moveX` + = 우, `moveY` + = 전진.
- `seats[i]`·`doors[i]`·`doorPoints[i]`는 같은 인덱스(0 = 운전석 FL, 이후 FR, RL, RR; 전용 문이 없으면 가장 가까운 문 재사용). 2륜의 hubs/wheels는 [F, R].
- `deform`의 magnitude = 패임 깊이(m, 0–0.4). `camera.shake` amplitude = rad. `vehicle:collision.impulse` = N·s 스칼라. `props.knock` impulse = Vector3(N·s). CityData `speedLimit` = m/s.
- 발소리 매핑: paver → concrete, dirt → sand, wood → concrete. 알 수 없는 사운드 id는 무음 더미 핸들 + 1회 경고.
- 광도 기준: 맑은 정오 태양 DirectionalLight intensity = π일 때 exposure 1.0, 야간 exposure ≤ 2.0. 발광 수치(§3.3)는 이 기준의 휘도이고 야간 조명에는 `uCityLights`를 곱한다.

### 13.6 셰이더·노출 소유
- 코어가 부팅 시 `THREE.ShaderChunk.bpFogPars`·`bpApplyFog`(기본 지수 안개)를 등록한다. env는 init에서 두 청크를 자기 구현으로 덮어쓴다. 커스텀 셰이더는 `#include <bpFogPars>`와 `bpApplyFog(color, worldPos)`만 쓴다. `env.fogGLSL`은 없다.
- `uExposure`의 갱신 주체는 gfx. 노출은 최종 패스에서 한 번만 곱한다.
- `gfx.setGrade(partial, layer = 'base' | 'override')`: base는 env 전용, override는 기절·컷신 같은 일시 연출용(`setGrade(null, 'override')`로 해제).
- 렌더러 생성·포스트는 gfx, `scene.background/environment/fog`·광원·`renderer.shadowMap` 설정은 env.

### 13.7 충돌 매트릭스
- 필터는 코어의 `physics.MASK.<GROUP>` 상수만 쓴다.
- 키네마틱 보행자 캡슐은 차량에게 움직이지 않는 벽이 된다. 그래서 캐릭터 캡슐은 `setSolverGroups(physics.groups(G.CHARACTER, 0))` + 충돌 이벤트만 켠다(질의·이벤트는 되고 힘은 주고받지 않음).
- 차량 → 보행자 피격은 characters가 `physics.onCollision`(started) + 상대속도로 판정: > 3 m/s 넘어짐, > 12 m/s 치명, 그 미만은 차체 밖으로 밀려남. vehicles는 상대가 `character`인 접촉을 접촉력 손상에서 제외한다.
- 피해 적용은 `Character.damage()` 한 곳: kind가 bullet|explosion이면 방탄이 먼저 흡수, 그 외는 방탄 무시. 머리 배율은 weapons가 `point.y − position.y > 0.86 × height`일 때 ×2.5를 넘긴다. 기본 체력: cop 150, 그 외 100. 플레이어 회복은 player가 `character.health`에 직접 쓴다.
- `fx:explosion`의 피해는 구독자가 적용한다(characters: damage + knockdown, vehicles: applyDamage). fx는 시각 효과와 강체 임펄스만.

### 13.8 지형 높이·콜라이더 분담·물
- 높이/표면 프로바이더는 단일 슬롯이며 **`ground`만** 등록한다(`city.groundY`·`city.surfaceAt`에 위임 — 합성 높이의 유일한 진실은 city). `world.surfaceAt(x, z, yHint?)`. 바퀴·발밑 표면은 레이가 맞은 콜라이더의 `userData.surface`를 우선한다.
- 레벨 0 콜라이더: **D1** = 블록 내부 전부(차도·보도·대지 바닥·광장·공원·호안·안벽·교량)를 구멍 없이 + CityData 경계의 60 m 정적 벽. **D2** = 그 외(해변, 수심 8 m에서 평탄화한 해저, 하천 바닥, 방파제, 경계 밖 지형).
- 물 규칙(P0): 캐릭터 발이 수면 − 1.2 m 아래 → player가 익수 피해 34/s. 차량 원점이 수면 − 0.8 m 아래 → `inWater`, 엔진 정지, 10초 뒤 `destroyed`(폭발 없음). y < 수면 − 30 m(안전망) → 플레이어는 `city.nearestWalkNode`로 이동, 그 외 엔티티는 디스폰.

### 13.9 입력 소유와 추가 액션
- 각 액션은 한 시스템만 읽는다. **player**: move*, sprint, jump, crouch, interact, attack, aim, reload, weaponNext/Prev, throttle, brake, steer, handbrake, horn, headlights, radioNext/Prev, job. **camera**: look, camera, lookBehind, photo. **hud**: weaponWheel, phone. **menu**: pause, ui*. **minimap**: map, mapZoom, mapPan.
- 추가 액션: `uiUp/uiDown/uiLeft/uiRight`(화살표·WASD / D패드·왼쪽 스틱), `uiAccept`(Enter·Space / A), `uiBack`(Esc·Backspace / B), `uiTabPrev/uiTabNext`(Q·E / LB·RB), `mapZoom`(휠 / LT·RT / 핀치), `mapPan`(드래그 / 왼쪽 스틱), `skip`(Space 0.6초 홀드 / A 홀드 / 터치 버튼), `job`(G / 차량에서 B / 터치 문맥 버튼). 컨텍스트 `'cutscene'` 추가(skip·pause만 유효).
- 모드 설정 주체: `'dead'`는 player(기절)·economy(체포), `'cutscene'`은 `camera.cutscene`만, `'paused'`는 menu·minimap, `'photo'`는 camera. 카메라의 foot/vehicle/aim 전환은 camera가 `player.inVehicle`과 `player.aiming`으로 스스로 정한다.
- 터치 추가(K): 상시 일시정지 버튼·레이더 탭 = 지도, 도보 재장전(무기 버튼 길게)·시점, 차량 뒤 보기·라디오·`job`, 컷신 건너뛰기, 포토 레이아웃. 탄창이 비면 자동 재장전.

### 13.10 상호작용 (player 소유)
```ts
player.addInteractable({ id, position: Vector3 | (() => Vector3), radius = 2, contexts = ['foot'] /* 'foot'|'vehicle' */,
                         promptKey, auto = false, maxSpeedKmh = 5, priority = 10, enabled?: () => boolean, onInteract() }) → remove()
player.aiming: boolean
```
- 판정은 player가 `update`에서 거리로 한다(게임플레이 트리거에 Rapier 센서를 쓰지 않는다). 매 프레임 승자 1개만 `player.interactable`과 `hud.prompt`에 노출: 뒤집힌 차 세우기 30 > 등록 항목 > 탑승 5 > 하차 0.
- `interact` 액션은 player만 읽는다. 터치 상호작용 버튼은 `player.interactable != null`일 때 그 프롬프트로 표시.

### 13.11 범죄 → 수배 (§10.4 보충)
- `crime`은 **가해 측만** 1건당 1회 발행한다(`witnessed` 필드 삭제, heat = 표값 × `severity ?? 1`).
- 발행자 — weapons: `shotFired`(1초 단위 합침). player: assault / hitAndRun / murder(사망 시 이것만), 피해자가 cop이면 copAssault / copMurder, carjack, vehicleTheft(`vehicle.owner == null`인 빈 차 첫 탑승), propertyDamage(5초 디바운스). police: reckless(경찰 시야 안 과속 ×1.5·적신호 진입, 10초당 1회).
- heat 변환은 **police만**: 경찰 시야 안이면 즉시. 아니면 목격자 규칙(P0, police 소유) — 범죄 지점 40 m 안에 시야가 닿는 살아 있는 보행자가 있으면 6초 뒤 가산. 둘 다 아니면 무시. `police.reportCrime(type, pos, {severity})`은 판정 없이 즉시 가산(미션·테스트용).
- `Vehicle.owner: 'player' | 'mission' | null`(spawn 옵션). 플레이어가 운전한 차는 'player'가 된다.
- `police.wanted`에 `searchRadius`(m), `clearIn`(s) 추가. "차를 바꾼다" = 미목격 상태에서 마지막으로 목격된 차량과 다른 차량에 탑승. 수배 해제는 도색의 효과다.

### 13.12 기절·체포·리스폰 (§10.6 보충)
- player: 체력 0 → `setMode('dead')`, `time.scale = 0.3`, `player:died {cause}` 발행까지만. police: 체포 조건 성립 → `player:busted {}` 발행과 수배 해제까지만.
- 이후 전 과정은 **economy(M2)만**: `player.setControl(false)` → 3초 뒤 `gfx.fx.fade` 0→1 → 차량 안이면 `leaveVehicle(true)` → `city.nearestPoi('hospital' | 'police_station')`로 `teleport` → `character.revive(100)` → `police.clear()` → 기절: `env.setTime(+6h)`, 비용 `min(500000, floor(money × 0.05))` / 체포: 비용 `min(800000, floor(money × 0.08))`, `weapons.clearAmmo(character)` → `await world.ready(150)` → `time.scale = 1`, fade 0, `setMode('playing')`, `setControl(true)`, `player:respawn {position}`.
- hud는 두 이벤트를 구독해 배너를 스스로 띄운다. missions는 두 이벤트에서 `missions.fail`만 호출하고, 재시작 제안은 `player:respawn` 뒤 `menu.confirm`으로.
- 스텁 economy는 4초 뒤 `spawn.player`로 리스폰시키고 `player:respawn`을 발행한다.

### 13.13 새 게임·저장·`flow` 시스템 (§10.2, §10.12 교체)
- **시작 위치는 옥상이 아니다**(건물은 속이 찬 프리즘). 플레이어는 `spawn.player`(안가 건물 출입구 앞 보도)에 선다. 옥탑방 옥상은 인트로 컷신 숏(≤ 8초, 건너뛰기 가능)으로만. v1 시작 차량은 항상 `bom`.
- CityData: `spawn: {player: {x, y, z, heading} /* 풋프린트 밖 ≥ 1.5 m, 보행 그래프 위 */, starterVehicle: {x, y, z, heading}, safehouse /* poi id */}`.
- 시스템 `flow`(INT 소유): 타이틀 → 새 게임/이어하기, 인트로, 자동 저장, 서비스 워커. 새 게임: `env.setTime(8.5)`, 맑음, `player.teleport(spawn.player)`, `vehicles.spawn('bom', {…starterVehicle, persistent: true, owner: 'player'})` → `game:started {isNew: true}`. 이어하기: `save.loadGame()` → `await world.ready(150)` → `game:started {isNew: false}`(항상 도보로 시작, 위치가 차도·수면이면 `city.nearestWalkNode`로 보정). **스텁 `flow`는 즉시 새 게임을 수행**하므로 `flow`가 없어도 `?autostart=1`로 플레이 가능하다.
- 플레이가 시작된 뒤의 새 게임·불러오기는 페이지를 `?new=1` / `?continue=1`로 다시 연다(런타임 리셋 훅 없음).
- 저장 프로바이더 등록 주체: `player`(I) {위치, 체력, 방탄, 무기} · `env`(B) {hours, day, weather} · `vehicles`(F2) `owner === 'player'`인 마지막 운전 차량 1대 · `economy`, `activities`(M2) · `missions`(M1). 같은 이름 중복 등록은 예외.
- 자동 저장 호출은 flow만: `mission:passed`, 그리고 안전할 때(비수배·비미션·비활동·playing) 5분마다. 안가 취침(M2): 상호작용 → 페이드, `env.setTime(+8h)`, 체력 100, `save.saveGame()`.
- economy는 `game:started {isNew: true}`에서 money = 150000. missions는 인트로가 끝나면 미션 1을 자동 시작(서 사장 전화 자막). 조작 힌트는 player가 액션별 최초 1회 `hud.prompt`(settings `game.hintsSeen.<action>`).

### 13.14 포토 모드 (camera 소유)
- camera가 `photo` 입력(F2)과 `onMode('photo')` 진입/종료(카메라 전환, `input.setContext('photo')`, 이전 모드 복원)를 처리한다. 포토 카메라는 플레이어에서 ≤ 8 m(구체 캐스트 충돌).
- 포토 컨텍스트에서 `attack` = 셔터 → `photo:taken {position, dir, fov}`. `uiBack`/`pause` = 나가기.
- `camera.photoSees(point, {maxPlayerDist = 15, maxAngleDeg = 20}?) → boolean`. 미션 6과 포토 스팟은 `photo:taken` 시점의 이 값만 쓴다.
- 패드·터치 진입: 일시정지 메뉴의 '포토 모드' 항목과 상호작용 프롬프트.

### 13.15 추가 API·이벤트
- weapons: `weapons.defs: Record<id, {id, name:{ko,en}, type, damage, rpm, mag, maxReserve, range, spreadDeg, reloadSec, price}>`, `weapons.current(c) → {id, mag, magSize, reserve, reloading} | null`, `weapons.inventory(c)`(같은 형식 배열), `weapons.clearAmmo(c)`.
- hud: `hud.setMeter(id, null | {labelKey, value /* 0..1 */, warnBelow?, warnAbove?})`(목표 아래, 동시 2개). menu: `menu.confirm({titleKey, bodyKey?, yesKey, noKey}) → Promise<boolean>`.
- hud가 스스로 처리하는 이벤트는 `money:changed`, `wanted:changed`, `player:enterVehicle/exitVehicle/damaged/died/busted`, `district:entered`, `radio:changed`, `i18n:changed`뿐. 목표·타이머·미터·임무 배너는 해당 시스템이 hud API로 호출.
- economy: `economy.stats() → [{key, value, format: 'int'|'money'|'time'|'km'|'pct'}]`, `economy.debt: {total: 38000000, paid}`(빚 진행률 = reason이 mission·activity인 수입 누적 ÷ total).
- activities: `activities.start(id) → Promise<Result> | null`, `activities.run(kind /* delivery | chauffeur | race | timetrial */, params) → Promise<Result>`, `activities.abort()`. `Result = {result: 'passed'|'failed'|'aborted', reasonKey?, place?, timeSec?, damage?, payout}`. 미션 1·2·5는 `activities.run`을 호출하고 대사·성공 기준·보상만 담당한다(자체 배달·대리·레이스 로직 금지). 미션 중에는 활동 시작 불가, 활동 중에는 미션 의뢰 비활성. 라운드 3에서 M2를 M1보다 먼저.
- peds: 내장 행동 `wander`(기본), `idle`, `scripted`(두뇌 정지, 호출자가 Character를 직접 조종), `flee`, `follow`. 미등록 이름은 `idle`로 폴백 + 경고. `peds.spawn`으로 만든 NPC와 `persistent` 차량은 링 디스폰·`clearArea` 대상이 아니다.
- police 전투 행동 opts: `{target = player.character, patrol?, sightRange = 30, fovDeg = 110, hearRange = 25, accuracy = 0.4}`. `npc.alert: 'idle'|'suspicious'|'hostile'`(시야 안 누적 1.5초 뒤 hostile), `npc:alert {npc, state}`.
- traffic: `createDriver(vehicle, {profile, cruiseKmh?, obeySignals?})`. 프로필 `racer` 추가(최고속의 90%, 신호 무시, 횡가속 0.8 g 기준 코너 감속). `followRoute(route) → Promise<boolean>`.
- characters: `enterVehicle`은 문에서 1.5 m 넘게 떨어져 있으면 먼저 걸어간다(최대 6초, 실패 시 false). `clips[name].userData = {loop, speed?, upperBody?, additive?}`.
- buildings: `buildings.facadeMaterial(style) → Material`, `buildings.styles`.
- 이벤트 추가: `game:started {isNew}`, `photo:taken`, `radio:changed {station}`, `activity:started {id}`, `activity:ended {id, result}`, `npc:alert`. `district:entered`는 player가 `city.districtAt`을 2 Hz로 조회해 바뀔 때 발행. 미션 페이로드: `mission:available {id, giver, position}`, `mission:started {id, title}`, `mission:objective {id, text}`, `mission:passed {id, title, reward}`, `mission:failed {id, title, reasonKey}`.
- audio가 스스로 구독해 재생: `env:lightning` → thunder, `fx:explosion` → explosion, `wanted:changed` → wanted_up/wanted_clear, `mission:passed/failed` → 스팅어. 그 밖의 소리는 원인 시스템이 `audio.play`.

### 13.16 CityData 추가 (WP-C)
- POI `type`(고정): `safehouse, garage, gunshop, hospital, police_station, gas, store, giver, story, race_start, timetrial_start, job_delivery, job_chauffeur, taxi_stand, bus_stop, collectible, stunt, photo_spot, landmark`. 스키마에 `pois[].data?`.
- 고정 id: `giver_seo`(옛골 별빛카센터 앞), `giver_kwak`(새벽항 경찰서 앞), `giver_jio`(PC방 접속 앞), `story_hotel`(은모래 호텔 진입로), `story_fishmarket`(어시장 하역장), `story_warehouse`(어시장에서 차로 ≥ 1.2 km), `story_yard_gate`, `story_container_4071`(통로 폭 ≥ 4 m), `race_haean`.
- 수량: job_delivery 4, job_chauffeur 3, timetrial_start 4. data: race/timetrial `{via: [[x, z]…], laps}`, stunt `{ramp: {x, y, z, heading}, landing: {x, z, radius}}`, photo_spot `{target: [x, y, z]}`.
- 랜드마크 대지: `lots[].use = 'landmark'` + POI id `tower, arena, station, cityhall, fishmarket, lighthouse_e, lighthouse_w, ferris`. 건물(E)은 이 대지를 건너뛰고 E2가 짓는다(그래서 프롭 키트 P1에서 `lighthouse`, `ferris_wheel`은 뺀다).
- `props[].type`은 §9.P 키트 이름만 쓴다. 키트 P0에 `ramp_stunt`(6 × 3.2 × 1.4 m, 컨벡스 콜라이더) 추가. props(D2)는 `propArt.get(type)`이 없는 타입을 종류당 1회 경고 후 건너뛴다.

### 13.17 스텁 보강 (WP-S1)
- `characterArt` 스텁: §9.G0의 본 계층 전체를 가진 Skeleton + 단순 스킨 메시, `bones` 맵, `attach()`, G0의 모든 클립 이름(walk/jog/sprint는 다리 사인 스윙, 나머지는 정지 포즈).
- `police`·`economy`·`weapons` 스텁은 최소 상태를 가진다: `setWanted/clear` → `wanted:changed`, `add/spend` → `money:changed`, `give/equip/current/inventory` → 캐릭터별 인벤토리(발사 없음).
- `activities` 스텁의 `run`은 sim 2초 뒤 `{result: 'passed', place: 1, timeSec: 0, damage: 0, payout: 0}`.
- 스텁 ground는 `buildTestYard(group)`를 export한다.

### 13.18 소유권 보충 (§5.3)
- 더 구체적인 경로가 우선한다. S2의 `tools/**`·`tests/**`에서 `tools/citymap.mjs`, `tools/modelgen/{vehicles,characters,props}/**`, 각 WP의 테스트는 제외.
- 모든 WP는 `tests/<자기 시스템>.*.test.mjs`와 `dev/<자기 시스템>*.html`을 추가로 소유한다. F1·G1은 `assets/textures/{vehicles|characters}/**`도 소유.
- 빈 css 파일은 생성 즉시 S2(`fonts.css`)·K(나머지) 소유. K2의 스타일은 자기 JS가 `<style>`로 주입.
- INT 소유: `sw.js`, `src/game/flow/**`, 코어. INT는 라운드 3 **다음** 단독 단계에서만 다른 WP 파일을 고친다.
- M1·M2 수용 추가: 미션 1–6(M1), 상점·리스폰·활동 각 1종(M2)을 `__bp` 스크립트로 완주하는 테스트 통과.
