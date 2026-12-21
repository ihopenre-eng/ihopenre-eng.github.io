# CORE_NOTES — 코어 런타임(WP-S1) 사용 노트

계약은 `GAME_PROMPT.md`(§6·§7·§13)다. 여기에는 "실제로 어떻게 도는가"와 코어가 계약에 덧붙인 것만 적는다.
더 자세한 것은 각 파일 머리말과 JSDoc에 있다. 좌표: Y 위, +X 동, +Z 남, heading θ → (sin θ, 0, cos θ), 타일 128 m.

## 1. 부팅 순서 (`index.html` → `src/boot.js` → `main.boot`)
1. `createContext`(core/context.js)가 코어 서비스를 만든다. 이때 `ctx.sys`는 비어 있다.
2. `loadSystems`(core/loader.js): ① 31개 모듈 import + `create(ctx, name)` 전부 → ② manifest 순서로 `await init()`.
3. gfx가 `ctx.scene`·`ctx.camera`(브라우저에서는 `ctx.renderer`도)를 만들지 않았으면 치명 오류 → `#fatal` 화면.
4. `world.setFocus(스폰)` → `world.ready(반경)` 대기. 반경은 `?fast=1`이면 72 m, 아니면 420 m. 240 s를 넘기면 오류만 기록하고 진행.
5. 전 시스템 `start()` → 첫 모드(`?autostart=1`이거나 menu가 빈 시스템이면 `playing`, 아니면 `menu`) → `?time ?weather ?pos ?vehicle` 적용 → `__bp.ready`.

스폰 지점: `?pos=` > `city.data.spawn.player` > 원점. `game:started`가 나중에 오면(메뉴 → 새 게임) 실행 파라미터를 한 번 더 적용한다.

## 2. 한 프레임과 훅
```
input.update
[playing·cutscene·dead·menu]  acc += realDt × time.scale;  acc ≥ 1/60 인 동안(최대 4회):
                              fixedUpdate(1/60) → physics.step() → postPhysics(1/60)
update(dt) → lateUpdate(dt) → scheduler.run() → gfx.render(dt)
```
- `time.dt`는 paused·photo·boot에서 0이다. update/lateUpdate는 그래도 매 프레임 불린다(UI·카메라가 돌아야 하므로).
- 페이즈별 호출 순서는 `src/manifest.js`의 `ORDER`. 목록에 없는 시스템도 훅이 있으면 불린다(목록 뒤, lateUpdate는 gfx 직전).
- 격리: 훅이 던지면 `ctx.errors`에 기록하고 계속 돈다. **연속 3회 또는 누적 30회** 실패한 (시스템, 훅)만 꺼지고 그 기록에 `disabled: true`가 붙는다.
  Promise를 돌려준 훅은 그 Promise가 끝날 때 성공·실패를 판정한다(`async update()`는 쓰지 말 것).
- 이벤트 리스너·스케줄러 작업·타일 빌드·높이 provider의 예외도 같은 방식으로 `ctx.reportError(sys, phase, err)`에 모인다.

## 3. 시스템 모듈 골격
```js
// src/world/props/props.js — 경로는 src/manifest.js 에 적힌 그대로. 이름이 다르면 "조용히" 스텁이 뜬다.
export default function create(ctx, name) {     // 동기. 여기서는 다른 시스템을 부르지 않는다.
  const off = [];
  return {
    name,
    async init() {                                 // 던지거나 90 s 안에 안 끝나면 스텁으로 교체된다
      ctx.sys.world.registerLayer({ name: 'props', levels: [0, 1], build });
      off.push(ctx.events.on('mode:changed', onMode));
    },
    start() {}, fixedUpdate(dt) {}, postPhysics(dt) {}, update(dt) {}, lateUpdate(dt) {},
    onMode(mode, prev) {}, onQuality(q) {}, onResize(width, height, dpr) {},
    dispose() { for (const f of off) f(); },      // init 실패 시에도 불린다: 씬에 넣은 것은 여기서 뺀다
  };
}
```
create/init 동안 한 `events.on`·`save.register`·`materials.register`·`scheduler.add*`·`world.registerLayer`·provider 등록은
시스템 이름으로 태그되고, init이 실패하면 코어가 `dispose()`를 부른 뒤 그 등록들을 걷어 낸다. **init 이후에 한 등록과
`ctx.scene`에 직접 붙인 Object3D는 코어가 모른다** → `dispose()`에서 직접 정리한다.

## 4. 로더와 폴백
우선순위: 실제 모듈(manifest `path`) → `src/_stubs/<name>.js` → 빈 시스템 `src/_stubs/_null.js`(`{name, isNull: true}`).
내려갈 때마다 `ctx.fallbacks`(= `__bp.fallbacks`)에 `{name, reason, using: 'stub'|'null', detail?}`가 쌓인다.

| reason | 뜻 |
| --- | --- |
| `missing` / `no-stub` | 실제 파일이 없다 / 스텁 파일도 없다 |
| `broken` | 파일은 있는데 import 실패(문법 오류, default export 없음) |
| `create-error` · `init-error` · `init-timeout` | `create()`가 던짐 · `init()`이 던짐/거부 · 90 s 초과 |
| `forced` | `?stub=a,b` 또는 `?only=a,b`(목록 밖 전부 스텁). `?only=`(빈 값)은 "전부 스텁" |

- `ctx.sysInfo[name] = {source: 'real'|'stub'|'null', reason, path}` (= `__bp.systems()`): 지금 무엇이 돌고 있는지 확인용.
- `world`는 코어 시스템이다. 스텁이 없고 `?only=`/`?stub=`의 영향을 받지 않으며, 실패하면 부팅이 치명 오류로 끝난다.
- 스텁은 필요한 것만 찾는다(HEAD 요청). 실제 모듈이 다 있으면 스텁 요청은 0건이다.
- 훅이 없는 시스템을 부르는 쪽은 `typeof ctx.sys.x.method === 'function'`으로 확인한다(빈 시스템에는 메서드가 없다).

## 5. 타일 레이어 (`ctx.sys.world`, src/world/tiles.js)
```js
ctx.sys.world.registerLayer({
  name: 'buildings',
  levels: [0, 1, 2],                 // 이 레이어가 만들 수 있는 레벨. 0 = tileNear 안, 1 = tileMid 안, 2 = tileFar 안
  *build(tile, level) {              // tile: {ix, iz, key, x0, z0, x1, z1, cx, cz, level}
    const group = new THREE.Group();
    try {
      for (const lot of lots(tile)) { group.add(make(lot, level)); yield; }   // 2–4 ms마다 yield
    } catch (e) { disposeAll(group); throw e; }
    return {
      object3d: group,                       // 코어가 씬에 붙이고 뗀다
      colliders(g) { g.addBox(...); },       // 레벨 0에서만, 코어 소유의 static group 으로 한 번 불린다
      lights: [{ x, y, z, color, intensity, radius, kind: 'lamp' }],   // 레벨 0·1에서만 world.lightSources 에 들어간다
      dispose() { disposeAll(group); },
    };
  },
});
```
- `build(tile, level)`은 타일이 `levels`에 있는 레벨에 **들어올 때마다 한 번** 불린다(레벨이 바뀌면 다시 불린다).
  새 결과를 붙인 뒤에 이전 레벨 결과를 버리므로 구멍이 안 생긴다. 레이어에 없는 레벨로 가면 결과는 바로 버려진다.
- 취소된 빌드는 제너레이터에 `return()`이 불린다 → 만들던 것은 `finally`에서 정리한다. Promise를 yield하면 기다려 준다.
- 한 레이어가 연속 3타일 실패하면 그 레이어만 꺼진다. 동시 빌드는 6개, 순서는 레벨 → 거리(진행·시선 방향 우선).
- `world.ready(r)`(Promise)·`isReady(r)`·`progress(r)`·`collidersReadyAt(x, z)`·`heightAt`·`surfaceAt`·`isWater`·`tileAt`·`snapshot()`.
  레벨 0 타일에만 콜라이더가 있으므로, 물리 바디는 `collidersReadyAt`이 true가 될 때까지 재워 둔다.
- 높이·표면 provider 슬롯은 하나씩이다(`setHeightProvider`/`setSurfaceProvider`, 지금은 ground 스텁이 차지). 3회 던지면 해제된다.
- 이벤트 `world:tileBuilt` / `world:tileDisposed`의 payload는 재사용 객체다. 보관하려면 복사한다.

## 6. `__bp` (브라우저 `window.__bp`, Node `ctx.bp`)
```js
await __bp.ready;  __bp.setManual(true);         // tools/shot.mjs 는 --live 가 없으면 이렇게 한다
await __bp.teleport(40, 20, Math.PI / 2);        // player.teleport → world.setFocus → 반경 72 m + 발밑 콜라이더까지 대기
const id = __bp.spawnVehicle('bom');  __bp.enterVehicle(id);
__bp.input({ throttle: 1, steer: -0.3 }, 2);     // 2초(시뮬 시간) 뒤 자동 해제. __bp.input(null) 은 전부 해제
await __bp.step(5);                              // 고정 스텝 300번(렌더 없음). __bp.render(n) 은 dt = 0 프레임 n개
const ok = await __bp.stepUntil(() => __bp.state().player.speedKmh > 30, 10);   // 시간 초과면 false
__bp.state(); __bp.errors; __bp.fallbacks; __bp.systems();
```
- `state().errors`·`state().fallbacks`는 **개수**다. 목록은 `__bp.errors`·`__bp.fallbacks`.
- 대상 시스템에 메서드가 없으면 조용히 무시하고 `console.warn`을 한 번 낸다(스텁 단계에서 도구가 죽지 않게).
- `step`/`render`/`stepUntil`/`teleport`는 Promise다. 항상 await 한다. 수동 모드의 `state().fps`는 의미가 없다.

## 7. Node 테스트 (`src/core/headless.js`)
```js
import { createHeadlessCtx } from '../src/core/headless.js';
const ctx = await createHeadlessCtx({ only: ['vehicles'] });   // 나머지는 스텁. 기본값은 "전부 스텁"
await ctx.step(3);  await ctx.until(() => done, 20);  ctx.bp.state();
ctx.dispose();                                                 // 반드시: 물리 월드와 시스템을 해제한다
```
- 옵션: `only`, `stub`, `seed`, `quality`(기본 low), `params`(§7.1 전부), `quiet`(오류 콘솔 출력 끔),
  `systems: {name: create함수 | 모듈 URL}`(그 시스템의 "실제 모듈"로 쓰는 테스트 대역), `initTimeoutSec`, `boot: false`(+ `await ctx.boot()`).
- 실행: `node --import ./tools/register.mjs --test tests/`. **tests/ 전체가 한 프로세스에서 돈다** → 전역 상태를 남기지 않는다.
- HEADLESS 규칙: `ctx.headless === true`면 `window`·`document`·canvas·WebGL·AudioContext가 없고 `ctx.renderer`·`ctx.canvas`는 null이다.
  `only`에 올릴 모듈은 최상위와 create/init에서 이들을 확인 없이 건드리지 않는다. `ctx.scene`·`ctx.camera`는 있다(gfx 스텁).
- 테스트 야드: `import { buildTestYard, YARD, yardHeightAt } from '../src/_stubs/ground.js'`.
  `buildTestYard({object3d, colliders, physics}, {origin})` — 반환값의 `heightAt(x, z)`는 **월드 좌표**를 받는다.

## 8. DOM 계약 (`index.html`, `css/boot.css`)
- `<canvas id="game">`(z 0) · gfx 오버레이(z 5) · `#ui-root`(z 10) · `#bp-notice`(z 60) · `#boot`(z 100) · `#fatal`(z 200).
- **`#ui-root`는 `pointer-events: none`** 이다. HUD·메뉴·터치 UI는 그 안에 자기 루트를 만들고 눌려야 하는 요소에만 `pointer-events: auto`를 준다.
- 부팅 화면: `#boot-bar`(scaleX)·`#boot-label`·`#boot-tip`. 코어가 `boot:progress {phase, fraction, label}`로 갱신하고 끝나면 `#boot.done`.
- `css/hud.css`·`menu.css`·`touch.css`는 비어 있다(각 UI WP가 채운다). 색·서체 변수는 `css/boot.css`의 `:root`에 있다.

## 9. 코어가 계약에 덧붙인 것
- 이벤트 `gfx:contextLost` / `gfx:contextRestored`: 손실 시 paused + 안내, 복구 시 `texgen.rebakeAll()` → `materials.refresh()` → 이벤트 → 자동 재개.
  렌더 타깃·PMREM처럼 GPU에만 있는 것을 가진 시스템은 `gfx:contextRestored`에서 다시 만든다.
- `bpFogPars`/`bpApplyFog` 청크를 쓰는 ShaderMaterial은 안개 유니폼을 선언하지 않아도 코어가 연결한다.
- `ctx.restart('new'|'continue')`: 플레이 시작 뒤의 새 게임·불러오기는 페이지를 `?new=1`/`?continue=1`로 다시 연다(런타임 리셋 없음).
- `ctx.main.hookHealth()`(꺼진 훅 확인), `ctx.main.perf`, `physics.MASK`(충돌 그룹 비트), `world.snapshot()`.
- 설정 메뉴는 `settings.set('graphics.tier', …)`만 하면 된다. 코어가 `setQuality`를 부른다(`?quality=`가 있으면 무시).
- `src/vehicles/blueprints.js`: 치수는 `bp.dims.*`, 성능은 `bp.perf.*`. `perf.zeroTo100`은 bus·sori에서 `null`이다(`perf.accel {toKmh, sec}` 사용).

## 10. 알려진 한계
- 소유 태그는 create/init 동안만 붙는다(§3). 시간 초과로 교체된 init은 나중에 끝날 수 있다 → init 안의 `await` 뒤에는
  `ctx.sys[name] === self`를 확인하고 씬·이벤트에 손대는 것이 안전하다.
- `physics.stats`는 `step()` 때만 갱신된다. 수동 모드에서 `world.heightAt` 등은 즉시 값이지만 타일 재배치는
  `world.update()` 또는 `isReady()`/`ready()` 호출 때 일어난다.
- 헤드리스 Chromium: 포인터 락 상태에서 합성 마우스 이동은 시점을 돌리지 못하고, 합성 버튼 이벤트에는 가짜 `movementX/Y`가
  실린다(실제 마우스와 무관). 시점 테스트는 `__bp.input({lookX, lookY})`나 `ctx.input.addLook`으로 한다.
- three r187에는 `PCFSoftShadowMap`이 없다(`PCFShadowMap` 사용). Rapier는 `await RAPIER.init()`을 여러 번 불러도 된다.
- 스텁 env는 낮 기준이다. 밤(`?time=0`)은 일부러 어둡게만 만든다(가로등·창문 불빛은 실제 env/lights의 일).
