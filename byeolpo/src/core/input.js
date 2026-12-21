// 별포 BYEOLPO — core/input.js
// Abstract action input (`ctx.input`, GAME_PROMPT §6.6, §13.5, §13.9). Game code asks for
// ACTIONS ('jump', 'throttle'), never for keys. Devices: 'kbm' | 'gamepad' | 'touch'
// (auto-switches to the last one used). Contexts select which bindings are live:
// 'foot' | 'vehicle' | 'menu' | 'map' | 'photo' | 'cutscene' (set through setContext).
//
// Sign conventions (§13.5): moveX +1 = right, moveY +1 = forward, steer +1 = right,
// throttle/brake 0..1. `look` is a per-frame increment in RADIANS: x + = turn right (yaw
// decreases), y + = look down. Mouse, stick and touch are converted here, with the user
// sensitivities applied; invert-Y and aim slow-down are the camera's business.
//
// Who reads what (§13.9) — every action has exactly one reader:
//   player   move*, sprint, jump, crouch, interact, attack, aim, reload, weaponNext/Prev,
//            throttle, brake, steer, handbrake, horn, headlights, radioNext/Prev, job
//   camera   look, lookX/lookY, camera, lookBehind, photo (+ the photo context)
//   hud      weaponWheel, phone          menu     pause, ui*, skip (cutscene: camera.cutscene)
//   minimap  map, mapZoom, mapPan*
//
// pressed()/released() are edge-exact in both worlds: read from update/lateUpdate they mean
// "since the previous frame"; read from fixedUpdate/postPhysics they mean "since the previous
// fixed step" (so a tap is seen by exactly one step even when a frame runs 0 or 2 steps).

const PAD_DEADZONE = 0.16;
const PAD_TRIGGER_DEADZONE = 0.06;
const DIGITAL_THRESHOLD = 0.5;
const DEVICE_SWITCH_MOUSE_PX = 6;
/** look conversion at sensitivity 1 */
const MOUSE_RAD_PER_PX = 0.0022;
const TOUCH_RAD_PER_PX = 0.0045;
const PAD_LOOK_RATE = 2.9;        // rad/s at full right-stick deflection
/** one wheel notch feeds a `wheelAxis` binding for this long (s), like a short trigger pull */
const WHEEL_AXIS_HOLD = 0.09;
const WHEEL_AXIS_HOLD_MAX = 0.45;
const SKIP_HOLD_SEC = 0.6;
const FALLBACK_DT = 1 / 60;

// Standard gamepad mapping indices.
const PB = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, SELECT: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const PA = { LX: 0, LY: 1, RX: 2, RY: 3 };

/**
 * A binding: any of these sources feed one action.
 * @typedef {Object} Binding
 * @property {string[]} [keys]                 KeyboardEvent.code values → +1
 * @property {string[]} [neg]                  codes → −1 (axes)
 * @property {number[]} [mouse]                mouse buttons (0 left, 1 middle, 2 right)
 * @property {1|-1} [wheel]                    one-frame pulse per wheel notch in this direction (1 = down/toward you)
 * @property {1|-1} [wheelAxis]                axis fed by the wheel: sign of "wheel down" (each notch holds ±1 for ~0.09 s)
 * @property {number[]} [pad]                  gamepad buttons (analog value when available) → +
 * @property {number[]} [padNeg]               gamepad buttons → − (axes)
 * @property {[number, number]} [padAxis]      [axis index, sign]
 * @property {boolean} [analog]                true: axis in −1..1 / 0..1; false (default): digital action (never negative)
 * @property {number} [hold]                   seconds the device source must be held before the action fires
 *                                             (`input.holdProgress(name)` gives 0..1 for a ring). Virtual input skips it.
 */

/** Bindings shared by the 'foot' and 'vehicle' contexts. */
const COMMON = {
  camera: { keys: ['KeyV'], pad: [PB.R3] },
  lookBehind: { keys: ['KeyC'], pad: [PB.RB] },
  map: { keys: ['KeyM'], pad: [PB.SELECT] },
  pause: { keys: ['Escape', 'KeyP'], pad: [PB.START] },
  photo: { keys: ['F2'] },
  phone: { keys: ['KeyT'], pad: [PB.DOWN] },
  attack: { mouse: [0] },
  aim: { mouse: [2] },
  // raw right-stick deflection for cameras that want their own response curve
  lookX: { padAxis: [PA.RX, 1], analog: true },
  lookY: { padAxis: [PA.RY, 1], analog: true },
};

const MOVE_X = { keys: ['KeyD', 'ArrowRight'], neg: ['KeyA', 'ArrowLeft'], padAxis: [PA.LX, 1], analog: true };
const MOVE_Y = { keys: ['KeyW', 'ArrowUp'], neg: ['KeyS', 'ArrowDown'], padAxis: [PA.LY, -1], analog: true };

/** @type {Record<string, Record<string, Binding>>} */
const DEFAULT_BINDINGS = {
  foot: {
    ...COMMON,
    moveX: MOVE_X,
    moveY: MOVE_Y,
    sprint: { keys: ['ShiftLeft', 'ShiftRight'], pad: [PB.A] },
    jump: { keys: ['Space'], pad: [PB.X] },
    crouch: { keys: ['ControlLeft', 'ControlRight'], pad: [PB.L3] },
    interact: { keys: ['KeyF'], pad: [PB.Y] },
    attack: { mouse: [0], pad: [PB.RT] },
    aim: { mouse: [2], pad: [PB.LT] },
    reload: { keys: ['KeyR'], pad: [PB.B] },
    weaponNext: { keys: ['KeyE'], wheel: 1, pad: [PB.RIGHT] },
    weaponPrev: { keys: ['KeyQ'], wheel: -1, pad: [PB.LEFT] },
    weaponWheel: { keys: ['Tab'], pad: [PB.LB] },
    job: { keys: ['KeyG'] },
  },
  vehicle: {
    ...COMMON,
    throttle: { keys: ['KeyW', 'ArrowUp'], pad: [PB.RT], analog: true },
    brake: { keys: ['KeyS', 'ArrowDown'], pad: [PB.LT], analog: true },
    steer: { keys: ['KeyD', 'ArrowRight'], neg: ['KeyA', 'ArrowLeft'], padAxis: [PA.LX, 1], analog: true },
    handbrake: { keys: ['Space'], pad: [PB.A] },
    horn: { keys: ['KeyH'], pad: [PB.L3] },
    headlights: { keys: ['KeyL'], pad: [PB.UP] },
    radioNext: { keys: ['KeyE'], pad: [PB.RIGHT] },
    radioPrev: { keys: ['KeyQ'], pad: [PB.LEFT] },
    interact: { keys: ['KeyF'], pad: [PB.Y] },
    job: { keys: ['KeyG'], pad: [PB.B] },
  },
  // Esc is `uiBack` here (not `pause`) so one key never both steps back and closes the menu.
  menu: {
    uiUp: { keys: ['ArrowUp', 'KeyW'], pad: [PB.UP], padAxis: [PA.LY, -1] },
    uiDown: { keys: ['ArrowDown', 'KeyS'], pad: [PB.DOWN], padAxis: [PA.LY, 1] },
    uiLeft: { keys: ['ArrowLeft', 'KeyA'], pad: [PB.LEFT], padAxis: [PA.LX, -1] },
    uiRight: { keys: ['ArrowRight', 'KeyD'], pad: [PB.RIGHT], padAxis: [PA.LX, 1] },
    uiAccept: { keys: ['Enter', 'NumpadEnter', 'Space'], pad: [PB.A] },
    uiBack: { keys: ['Escape', 'Backspace'], pad: [PB.B] },
    uiTabPrev: { keys: ['KeyQ'], pad: [PB.LB] },
    uiTabNext: { keys: ['KeyE'], pad: [PB.RB] },
    moveX: { padAxis: [PA.LX, 1], analog: true },
    moveY: { padAxis: [PA.LY, -1], analog: true },
    pause: { keys: ['KeyP'], pad: [PB.START] },
  },
  map: {
    // mapZoom: + = zoom in; integrate with time.realDt (keys/triggers hold, wheel pulses)
    mapZoom: { keys: ['KeyE', 'Equal', 'NumpadAdd'], neg: ['KeyQ', 'Minus', 'NumpadSubtract'], wheelAxis: -1, pad: [PB.RT], padNeg: [PB.LT], analog: true },
    // mapPanX/Y: pan rate from keys / left stick (x + = east, y + = north); mapPan: drag button
    mapPanX: MOVE_X,
    mapPanY: MOVE_Y,
    mapPan: { mouse: [0] },
    moveX: MOVE_X,
    moveY: MOVE_Y,
    uiAccept: { keys: ['Enter', 'NumpadEnter', 'Space'], pad: [PB.A] },
    uiBack: { keys: ['Escape', 'Backspace'], pad: [PB.B] },
    uiTabPrev: { pad: [PB.LB] },
    uiTabNext: { pad: [PB.RB] },
    map: { keys: ['KeyM'], pad: [PB.SELECT] },
    pause: { keys: ['KeyP'], pad: [PB.START] },
  },
  photo: {
    moveX: MOVE_X,
    moveY: MOVE_Y,
    moveZ: { keys: ['KeyE', 'Space'], neg: ['KeyQ', 'ControlLeft'], pad: [PB.RT], padNeg: [PB.LT], analog: true },
    sprint: { keys: ['ShiftLeft', 'ShiftRight'], pad: [PB.L3] },
    rollLeft: { keys: ['KeyZ'], pad: [PB.LB] },
    rollRight: { keys: ['KeyX'], pad: [PB.RB] },
    zoomIn: { keys: ['Equal', 'NumpadAdd'], wheel: -1, pad: [PB.UP] },
    zoomOut: { keys: ['Minus', 'NumpadSubtract'], wheel: 1, pad: [PB.DOWN] },
    attack: { mouse: [0], keys: ['Enter', 'NumpadEnter'], pad: [PB.A] },   // shutter (§13.14)
    uiBack: { keys: ['Escape', 'Backspace'], pad: [PB.B] },
    pause: { keys: ['KeyP'], pad: [PB.START] },
    photo: { keys: ['F2'] },
    camera: { keys: ['KeyV'], pad: [PB.R3] },
    lookX: { padAxis: [PA.RX, 1], analog: true },
    lookY: { padAxis: [PA.RY, 1], analog: true },
  },
  // Only skip and pause mean anything while a cutscene plays (§13.9).
  cutscene: {
    skip: { keys: ['Space', 'Enter'], pad: [PB.A], hold: SKIP_HOLD_SEC },
    pause: { keys: ['Escape', 'KeyP'], pad: [PB.START] },
  },
};

export const CONTEXTS = Object.freeze(['foot', 'vehicle', 'menu', 'map', 'photo', 'cutscene']);
/** contexts that produce `look` from mouse / right stick */
const LOOK_CONTEXTS = new Set(['foot', 'vehicle', 'photo']);
/** contexts in which the game owns keyboard and pointer (pointer lock is kept) */
const GAME_CONTEXTS = new Set(['foot', 'vehicle', 'photo', 'cutscene']);

/**
 * @typedef {'foot'|'vehicle'|'menu'|'map'|'photo'|'cutscene'} InputContext
 *
 * @typedef {Object} Input
 * @property {(name: string) => number} axis       analog value of an action (digital actions give 0/1).
 *           'moveX','moveY','steer','mapZoom','mapPanX/Y','lookX/Y' are −1..1; 'throttle','brake' 0..1
 * @property {(name: string) => boolean} down      held right now
 * @property {(name: string) => boolean} pressed   went down since the previous frame (or fixed step, see file header)
 * @property {(name: string) => boolean} released  went up since the previous frame (or fixed step)
 * @property {{x: number, y: number}} look         view increment of this frame in RADIANS (x + = right,
 *           y + = down), sensitivities applied. Zero outside the foot/vehicle/photo contexts.
 * @property {{x: number, y: number}} pan          drag of this frame in CSS px while `mapPan` is down
 *           (mouse) plus whatever `addPan` received (touch). x + = right, y + = down.
 * @property {(name: string, value: number|boolean) => void} setVirtual
 *           Inject a value for an action (touch UI, tests). It stays until set again; 0/false releases.
 *           Virtual values ignore the current context and `hold`. A set→clear within one frame still yields a press.
 * @property {() => void} clearVirtual             release every virtual input
 * @property {(dx: number, dy: number, radians?: boolean) => void} addLook
 *           Add to this frame's look. Default unit: CSS px of a touch drag (converted with
 *           `controls.touchSens`); pass `radians = true` to add radians as they are (tests, gyro).
 * @property {(dx: number, dy: number) => void} addPan    add to this frame's `pan` (CSS px)
 * @property {(name: string) => number} holdProgress      0..1 progress of a `hold` binding (e.g. 'skip')
 * @property {'kbm'|'gamepad'|'touch'} device
 * @property {(d: 'kbm'|'gamepad'|'touch') => void} setDevice
 * @property {InputContext} context
 * @property {(c: InputContext) => void} setContext
 *           foot ↔ vehicle keeps held inputs alive. Entering or leaving any other context makes every
 *           button that is physically held at that moment wait for a release (no phantom presses).
 * @property {() => void} requestPointerLock       call from a user gesture
 * @property {() => void} exitPointerLock
 * @property {boolean} pointerLocked
 * @property {(strength: number, ms: number) => void} vibrate   gamepad rumble / phone vibration (0..1)
 * @property {(context: string, action: string, binding: Binding) => void} bind   add or replace a binding
 * @property {(context: string) => Record<string, Binding>} bindings              live binding table (read-only use)
 * @property {(code: string) => boolean} key       raw key state by KeyboardEvent.code
 * @property {{x: number, y: number, buttons: number, inside: boolean}} mouse    raw pointer state (client px)
 * @property {Gamepad|null} pad                    raw active gamepad snapshot
 * @property {() => void} update                   main.js: once per frame
 * @property {() => void} beginFixedStep           main.js: before each fixed step
 * @property {() => void} endFixedSteps            main.js: after the last fixed step of a frame
 * @property {() => void} releaseAll               drop every held key/button (blur, mode change)
 * @property {() => void} dispose
 */

/**
 * @param {{canvas?: HTMLElement|null, events?: import('./events.js').Events, settings?: import('./settings.js').Settings,
 *          time?: {realDt: number}, config?: {touchDevice?: boolean}, headless?: boolean}} ctx
 * @returns {Input}
 */
export function createInput(ctx) {
  const hasDom = !ctx.headless && typeof window !== 'undefined' && typeof document !== 'undefined';
  const canvas = ctx.canvas || null;
  const events = ctx.events || null;
  const settings = ctx.settings || null;

  /** deep copy so bind() never mutates the defaults */
  const tables = /** @type {Record<string, Record<string, Binding>>} */ (JSON.parse(JSON.stringify(DEFAULT_BINDINGS)));

  let device = ctx.config && ctx.config.touchDevice ? 'touch' : 'kbm';
  let context = 'foot';

  // ---- per-action state ----
  /** @type {Map<string, any>} */
  const actions = new Map();
  /** @type {any[]} same objects as `actions`, for allocation-free iteration */
  const actionList = [];
  function act(name) {
    let a = actions.get(name);
    if (!a) {
      a = { name, value: 0, down: false, fp: false, fr: false, xp: false, xr: false, pendP: false, pendR: false, virtual: 0, vLatch: false, suppressed: false, heldFor: 0, holdNeed: 0 };
      actions.set(name, a);
      actionList.push(a);
    }
    return a;
  }
  for (const c of CONTEXTS) for (const name of Object.keys(tables[c])) act(name);

  // ---- raw device state ----
  /** @type {Set<string>} */
  const keys = new Set();
  /** keys that went down since the last update (so a tap shorter than a frame still counts) */
  /** @type {Set<string>} */
  const keyLatch = new Set();
  const mouse = { x: 0, y: 0, buttons: 0, inside: false };
  let mouseLatch = 0;
  let wheelUp = 0;
  let wheelDown = 0;
  let wheelUpHold = 0;
  let wheelDownHold = 0;
  let lookAccX = 0;
  let lookAccY = 0;
  let addAccX = 0;      // radians
  let addAccY = 0;
  let panAccX = 0;      // px
  let panAccY = 0;
  let pointerLocked = false;
  let wantUnlock = false;
  let mouseTravel = 0;
  /** @type {Gamepad|null} */
  let pad = null;
  let padCount = 0;
  let inFixed = false;
  // Set when entering/leaving a UI context: whatever is physically held at that moment must be
  // released once before it counts (sprinting into a shop must not "accept" its first item).
  let suppressHeld = false;
  let sensMouse = 1;
  let sensPad = 1;
  let sensTouch = 1;
  let vibration = true;
  const look = { x: 0, y: 0 };
  const pan = { x: 0, y: 0 };

  function readSettings() {
    if (!settings) return;
    sensMouse = Number(settings.get('controls.mouseSens', 1)) || 1;
    sensPad = Number(settings.get('controls.padSens', 1)) || 1;
    sensTouch = Number(settings.get('controls.touchSens', 1)) || 1;
    vibration = settings.get('controls.vibration', true) !== false;
  }
  readSettings();
  const offSettings = events ? events.on('settings:changed', readSettings) : null;

  function setDevice(d) {
    if (d === device) return;
    device = d;
    if (events) events.emit('input:device', { device: d });
  }

  // ---- DOM listeners ----
  /** @type {Array<[EventTarget, string, any, any]>} */
  const listeners = [];
  function listen(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    listeners.push([target, type, fn, opts]);
  }

  /** @type {Set<string>} */
  let boundCodes = new Set();
  function rebuildBoundCodes() {
    boundCodes = new Set();
    for (const c of CONTEXTS) {
      for (const b of Object.values(tables[c])) {
        if (b.keys) for (const k of b.keys) boundCodes.add(k);
        if (b.neg) for (const k of b.neg) boundCodes.add(k);
      }
    }
  }
  rebuildBoundCodes();

  function typing(e) {
    const t = e.target;
    if (!t || !t.tagName) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  function releaseAll() {
    keys.clear();
    keyLatch.clear();
    mouse.buttons = 0;
    mouseLatch = 0;
  }

  if (hasDom) {
    listen(window, 'keydown', (e) => {
      if (typing(e)) return;
      // During play the game owns the keyboard (no page scroll on Space, no focus walk on Tab).
      // In menu/map contexts the DOM UI owns it, so native behaviour is left alone.
      if (GAME_CONTEXTS.has(context) && boundCodes.has(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
      if (e.repeat) return;
      keys.add(e.code);
      keyLatch.add(e.code);
      setDevice('kbm');
    });
    listen(window, 'keyup', (e) => {
      keys.delete(e.code);
    });
    listen(window, 'blur', releaseAll);
    listen(document, 'visibilitychange', () => {
      if (document.hidden) releaseAll();
    });

    const target = canvas || window;
    listen(target, 'mousedown', (e) => {
      setDevice('kbm');
      if (canvas && !pointerLocked && LOOK_CONTEXTS.has(context) && device === 'kbm') {
        // First click captures the mouse; it must not also fire a weapon.
        api.requestPointerLock();
        return;
      }
      mouse.buttons |= 1 << e.button;
      mouseLatch |= 1 << e.button;
    });
    listen(window, 'mouseup', (e) => {
      mouse.buttons &= ~(1 << e.button);
    });
    listen(window, 'mousemove', (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      if (pointerLocked) {
        lookAccX += e.movementX || 0;
        lookAccY += e.movementY || 0;
        setDevice('kbm');
      } else {
        if (context === 'map' && (mouse.buttons & 1)) {
          panAccX += e.movementX || 0;
          panAccY += e.movementY || 0;
        }
        if (device !== 'kbm') {
          mouseTravel += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0);
          if (mouseTravel > DEVICE_SWITCH_MOUSE_PX * 20) {
            mouseTravel = 0;
            if (device !== 'touch') setDevice('kbm');
          }
        }
      }
    });
    listen(target, 'wheel', (e) => {
      if (GAME_CONTEXTS.has(context) || context === 'map') e.preventDefault();
      if (e.deltaY > 0) wheelDown++;
      else if (e.deltaY < 0) wheelUp++;
    }, { passive: false });
    listen(target, 'contextmenu', (e) => e.preventDefault());
    if (canvas) {
      listen(canvas, 'mouseenter', () => { mouse.inside = true; });
      listen(canvas, 'mouseleave', () => { mouse.inside = false; });
    }
    listen(document, 'pointerlockchange', () => {
      const was = pointerLocked;
      pointerLocked = !!canvas && document.pointerLockElement === canvas;
      if (was && !pointerLocked) {
        mouse.buttons = 0;
        // The browser swallows the Esc that releases the pointer, so treat an unexpected
        // release during play as the pause key.
        if (!wantUnlock && GAME_CONTEXTS.has(context) && document.hasFocus()) {
          const a = act('pause');
          a.vLatch = true;
        }
      }
      wantUnlock = false;
    });
    listen(window, 'touchstart', () => setDevice('touch'), { passive: true });
    listen(window, 'gamepadconnected', () => { padCount++; });
    listen(window, 'gamepaddisconnected', () => { padCount = Math.max(0, padCount - 1); });
  }

  // ---- sampling ----
  function keyHeld(codes) {
    for (let i = 0; i < codes.length; i++) if (keys.has(codes[i]) || keyLatch.has(codes[i])) return true;
    return false;
  }

  function pollPad() {
    pad = null;
    // Browsers announce a pad (gamepadconnected) on its first button press; until then there
    // is nothing to poll and getGamepads() would only allocate.
    if (!hasDom || padCount === 0 || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected && p.mapping === 'standard') { pad = p; break; }
      if (p && p.connected && !pad) pad = p;
    }
    if (!pad) return;
    let active = false;
    for (let i = 0; i < pad.buttons.length; i++) if (pad.buttons[i].pressed) { active = true; break; }
    if (!active) for (let i = 0; i < Math.min(4, pad.axes.length); i++) if (Math.abs(pad.axes[i]) > 0.5) { active = true; break; }
    if (active) setDevice('gamepad');
  }

  function padButton(i) {
    if (!pad || !pad.buttons[i]) return 0;
    const b = pad.buttons[i];
    const v = typeof b.value === 'number' ? b.value : b.pressed ? 1 : 0;
    return v > PAD_TRIGGER_DEADZONE ? v : b.pressed ? 1 : 0;
  }

  function padAxis(i) {
    if (!pad || pad.axes[i] === undefined) return 0;
    const v = pad.axes[i];
    const a = Math.abs(v);
    if (a < PAD_DEADZONE) return 0;
    return Math.sign(v) * (a - PAD_DEADZONE) / (1 - PAD_DEADZONE);
  }

  function sample(b) {
    let v = 0;
    if (b.keys && keyHeld(b.keys)) v += 1;
    if (b.neg && keyHeld(b.neg)) v -= 1;
    if (b.mouse) for (let i = 0; i < b.mouse.length; i++) if ((mouse.buttons | mouseLatch) & (1 << b.mouse[i])) v = 1;
    if (b.wheel === 1 && wheelDown > 0) v = 1;
    if (b.wheel === -1 && wheelUp > 0) v = 1;
    if (b.wheelAxis) v += b.wheelAxis * ((wheelDownHold > 0 ? 1 : 0) - (wheelUpHold > 0 ? 1 : 0));
    if (pad) {
      if (b.pad) for (let i = 0; i < b.pad.length; i++) v = Math.max(v, padButton(b.pad[i]));
      if (b.padNeg) for (let i = 0; i < b.padNeg.length; i++) v -= padButton(b.padNeg[i]);
      if (b.padAxis) v += padAxis(b.padAxis[0]) * b.padAxis[1];
    }
    // a digital action bound to half of a stick must not fire on the opposite half
    if (!b.analog && v < 0) v = 0;
    return v;
  }

  function update() {
    pollPad();
    const table = tables[context] || tables.foot;
    const rdt = ctx.time && ctx.time.realDt > 0 ? ctx.time.realDt : FALLBACK_DT;

    wheelDownHold = Math.min(WHEEL_AXIS_HOLD_MAX, wheelDownHold + wheelDown * WHEEL_AXIS_HOLD);
    wheelUpHold = Math.min(WHEEL_AXIS_HOLD_MAX, wheelUpHold + wheelUp * WHEEL_AXIS_HOLD);

    for (let i = 0; i < actionList.length; i++) {
      const a = actionList[i];
      const b = table[a.name];
      let v = b ? sample(b) : 0;
      const deviceHeld = Math.abs(v) > DIGITAL_THRESHOLD;
      if (suppressHeld && deviceHeld && !a.down) a.suppressed = true;
      if (a.suppressed) {
        if (deviceHeld) v = 0;
        else a.suppressed = false;
      }
      a.holdNeed = b && b.hold ? b.hold : 0;
      if (a.holdNeed > 0) {
        a.heldFor = Math.abs(v) > DIGITAL_THRESHOLD ? a.heldFor + rdt : 0;
        if (a.heldFor < a.holdNeed) v = 0;
      } else {
        a.heldFor = 0;
      }
      v += a.virtual;
      if (a.vLatch && Math.abs(v) < DIGITAL_THRESHOLD) v = 1;
      a.vLatch = false;
      v = v > 1 ? 1 : v < -1 ? -1 : v;
      const wasDown = a.down;
      a.value = v;
      a.down = Math.abs(v) > DIGITAL_THRESHOLD;
      a.fp = a.down && !wasDown;
      a.fr = !a.down && wasDown;
      if (a.fp) a.pendP = true;
      if (a.fr) a.pendR = true;
    }

    // look (radians)
    let lx = 0;
    let ly = 0;
    if (LOOK_CONTEXTS.has(context)) {
      lx += lookAccX * MOUSE_RAD_PER_PX * sensMouse;
      ly += lookAccY * MOUSE_RAD_PER_PX * sensMouse;
      if (pad) {
        lx += padAxis(PA.RX) * PAD_LOOK_RATE * sensPad * rdt;
        ly += padAxis(PA.RY) * PAD_LOOK_RATE * sensPad * rdt;
      }
    }
    look.x = lx + addAccX;
    look.y = ly + addAccY;
    lookAccX = lookAccY = addAccX = addAccY = 0;
    pan.x = panAccX;
    pan.y = panAccY;
    panAccX = panAccY = 0;

    suppressHeld = false;
    keyLatch.clear();
    mouseLatch = 0;
    wheelUp = wheelDown = 0;
    wheelDownHold = Math.max(0, wheelDownHold - rdt);
    wheelUpHold = Math.max(0, wheelUpHold - rdt);
  }

  /** @type {Input} */
  const api = {
    look,
    pan,
    mouse,
    get pad() {
      return pad;
    },
    get device() {
      return /** @type {any} */ (device);
    },
    setDevice,
    get context() {
      return /** @type {any} */ (context);
    },
    setContext(c) {
      if (!tables[c]) throw new Error('input.setContext: unknown context "' + c + '"');
      if (c === context) return;
      // foot ↔ vehicle keeps holds alive (W keeps driving after you get in); any switch that
      // involves another context makes held buttons wait for a release first.
      const gameplay = (x) => x === 'foot' || x === 'vehicle';
      if (!gameplay(c) || !gameplay(context)) suppressHeld = true;
      context = /** @type {any} */ (c);
      if (hasDom && !GAME_CONTEXTS.has(c) && pointerLocked) api.exitPointerLock();
      if (events) events.emit('input:context', { context: c });
    },
    get pointerLocked() {
      return pointerLocked;
    },
    requestPointerLock() {
      if (!canvas || !canvas.requestPointerLock || pointerLocked) return;
      try {
        const r = canvas.requestPointerLock();
        if (r && typeof r.catch === 'function') r.catch(() => {});
      } catch (e) { /* not in a user gesture: ignore */ }
    },
    exitPointerLock() {
      if (!hasDom || !pointerLocked) return;
      wantUnlock = true;
      try {
        document.exitPointerLock();
      } catch (e) { /* ignore */ }
    },
    axis(name) {
      const a = actions.get(name);
      return a ? a.value : 0;
    },
    down(name) {
      const a = actions.get(name);
      return a ? a.down : false;
    },
    pressed(name) {
      const a = actions.get(name);
      return a ? (inFixed ? a.xp : a.fp) : false;
    },
    released(name) {
      const a = actions.get(name);
      return a ? (inFixed ? a.xr : a.fr) : false;
    },
    holdProgress(name) {
      const a = actions.get(name);
      if (!a || !(a.holdNeed > 0)) return 0;
      return a.heldFor >= a.holdNeed ? 1 : a.heldFor / a.holdNeed;
    },
    setVirtual(name, value) {
      const a = act(name);
      const v = value === true ? 1 : value === false || value === null || value === undefined ? 0 : Number(value) || 0;
      if (Math.abs(v) > DIGITAL_THRESHOLD && Math.abs(a.virtual) <= DIGITAL_THRESHOLD) a.vLatch = true;
      a.virtual = v;
    },
    clearVirtual() {
      for (let i = 0; i < actionList.length; i++) {
        actionList[i].virtual = 0;
        actionList[i].vLatch = false;
      }
    },
    addLook(dx, dy, radians) {
      const k = radians ? 1 : TOUCH_RAD_PER_PX * sensTouch;
      addAccX += dx * k;
      addAccY += dy * k;
    },
    addPan(dx, dy) {
      panAccX += dx;
      panAccY += dy;
    },
    vibrate(strength, ms) {
      if (!vibration || !hasDom) return;
      const s = strength < 0 ? 0 : strength > 1 ? 1 : strength;
      try {
        if (device === 'gamepad' && pad && pad.vibrationActuator && pad.vibrationActuator.playEffect) {
          pad.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: s, weakMagnitude: s * 0.6 });
        } else if (device === 'touch' && navigator.vibrate) {
          navigator.vibrate(Math.round(ms * (0.4 + 0.6 * s)));
        }
      } catch (e) { /* haptics are best effort */ }
    },
    bind(ctxName, action, binding) {
      if (!tables[ctxName]) throw new Error('input.bind: unknown context "' + ctxName + '"');
      tables[ctxName][action] = binding;
      act(action);
      rebuildBoundCodes();
    },
    bindings(ctxName) {
      return tables[ctxName];
    },
    key(code) {
      return keys.has(code);
    },
    update,
    beginFixedStep() {
      inFixed = true;
      for (let i = 0; i < actionList.length; i++) {
        const a = actionList[i];
        a.xp = a.pendP;
        a.xr = a.pendR;
        a.pendP = false;
        a.pendR = false;
      }
    },
    endFixedSteps() {
      inFixed = false;
    },
    releaseAll,
    dispose() {
      for (const [t, type, fn, opts] of listeners) t.removeEventListener(type, fn, opts);
      listeners.length = 0;
      if (offSettings) offSettings();
    },
  };
  return api;
}

export default createInput;
