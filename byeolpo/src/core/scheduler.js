// 별포 BYEOLPO — core/scheduler.js
// Cooperative time-sliced task runner (`ctx.scheduler`, GAME_PROMPT §7.4). Long jobs (tile
// builds, texture bakes, env-map faces) are written as generators that `yield` every 2–4 ms;
// main.js calls `run(budget)` once per frame so nothing hitches the frame.

const DEFAULT_BUDGET_MS = 4;

/**
 * @typedef {Object} SchedulerTask   Handle returned by `addTask` (lower-level than `add`).
 * @property {string} label
 * @property {number} priority       higher runs first; may be changed while queued
 * @property {'queued'|'waiting'|'done'|'failed'|'cancelled'} state
 * @property {() => void} cancel     stop the task (its generator gets `.return()`); the promise
 *                                   from `add` then rejects with an Error whose `cancelled` is true
 * @property {any} result            return value once state === 'done'
 * @property {any} error             thrown value once state === 'failed'
 *
 * @typedef {Object} Scheduler
 * @property {(gen: Generator|(() => Generator), opts?: {priority?: number, label?: string}) => Promise<any> & {task: SchedulerTask, cancel: () => void}} add
 *           Queue a generator. Resolves with its return value. A task may `yield` a Promise to
 *           sleep until it settles (the resolved value is sent back into the generator).
 * @property {(gen: Generator|(() => Generator), opts?: {priority?: number, label?: string, onDone?: (task: SchedulerTask) => void}) => SchedulerTask} addTask
 *           Same as `add` without the Promise wrapper (no allocation for a promise chain).
 * @property {(budgetMs?: number) => number} run        run queued work for at most `budgetMs`
 *           (default: the configured budget); returns the ms actually spent. main.js only.
 * @property {(ms: number) => void} setBudget
 * @property {number} budget
 * @property {number} pending                           tasks not finished yet (queued + waiting)
 * @property {() => Promise<void>} idle                 resolves when nothing is pending
 * @property {(filter?: (task: SchedulerTask) => boolean, maxMs?: number) => number} flush
 *           run matching queued tasks to completion right now, ignoring the frame budget
 *           (tests / teleports). Tasks sleeping on a Promise cannot be flushed. Returns tasks finished.
 * @property {{lastMs: number, maxMs: number, slices: number, completed: number}} stats
 * @property {string|null} owner                         Loader only: tag given to tasks queued from now on.
 * @property {(tag: string) => number} cancelOwned       Loader only: cancel the unfinished tasks carrying `tag`.
 */

/**
 * @param {{now?: () => number, onError?: (label: string, err: any) => void}} [deps]
 * @returns {Scheduler}
 */
export function createScheduler(deps = {}) {
  const now = deps.now || (() => performance.now());
  const onError = deps.onError || ((label, err) => console.error('[scheduler] task "' + label + '" failed', err));
  /** @type {any[]} */
  const queue = []; // runnable tasks, kept in insertion order; the best one is searched per slice
  /** @type {Set<any>} tasks sleeping on a promise (so cancelOwned can find them) */
  const sleepers = new Set();
  let waiting = 0;
  let owner = null;
  let seq = 0;
  let budget = DEFAULT_BUDGET_MS;
  /** @type {Array<() => void>} */
  let idleWaiters = [];
  const stats = { lastMs: 0, maxMs: 0, slices: 0, completed: 0 };

  function notifyIdle() {
    if (queue.length === 0 && waiting === 0 && idleWaiters.length) {
      const w = idleWaiters;
      idleWaiters = [];
      for (let i = 0; i < w.length; i++) w[i]();
    }
  }

  function finish(task, state, value) {
    task.state = state;
    if (state === 'done') task.result = value;
    else task.error = value;
    task.gen = null;
    stats.completed++;
    if (task.onDone) {
      try {
        task.onDone(task);
      } catch (err) {
        onError(task.label + ':onDone', err);
      }
    }
  }

  function removeFromQueue(task) {
    const i = queue.indexOf(task);
    if (i >= 0) queue.splice(i, 1);
  }

  /** Advance one slice. Returns false when the task left the runnable queue. */
  function slice(task) {
    let r;
    try {
      if (!task.gen) task.gen = typeof task.src === 'function' ? task.src() : task.src;
      if (task.throwValue !== undefined) {
        const e = task.throwValue;
        task.throwValue = undefined;
        r = task.gen.throw(e);
      } else {
        const send = task.sendValue;
        task.sendValue = undefined;
        r = task.gen.next(send);
      }
    } catch (err) {
      removeFromQueue(task);
      finish(task, 'failed', err);
      return false;
    }
    stats.slices++;
    if (r.done) {
      removeFromQueue(task);
      finish(task, 'done', r.value);
      return false;
    }
    const v = r.value;
    if (v && typeof v.then === 'function') {
      // Sleep until the promise settles, then resume with its value (or throw into the task).
      removeFromQueue(task);
      task.state = 'waiting';
      waiting++;
      sleepers.add(task);
      v.then(
        (val) => {
          if (task.state !== 'waiting') return;
          waiting--;
          sleepers.delete(task);
          task.state = 'queued';
          task.sendValue = val;
          queue.push(task);
        },
        (err) => {
          if (task.state !== 'waiting') return;
          waiting--;
          sleepers.delete(task);
          task.state = 'queued';
          task.throwValue = err === undefined ? new Error('rejected') : err;
          queue.push(task);
        },
      );
      return false;
    }
    return true;
  }

  function best(filter) {
    let pick = null;
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      if (filter && !filter(t)) continue;
      if (!pick || t.priority > pick.priority || (t.priority === pick.priority && t.seq < pick.seq)) pick = t;
    }
    return pick;
  }

  function addTask(src, opts = {}) {
    if (!src || (typeof src !== 'function' && typeof src.next !== 'function')) {
      throw new TypeError('scheduler.add: expected a generator or a generator function');
    }
    const task = {
      label: opts.label || 'task',
      priority: opts.priority || 0,
      state: 'queued',
      result: undefined,
      error: undefined,
      src,
      gen: null,
      seq: seq++,
      sendValue: undefined,
      throwValue: undefined,
      onDone: opts.onDone || null,
      owner,
      cancel() {
        if (task.state !== 'queued' && task.state !== 'waiting') return;
        if (task.state === 'waiting') {
          waiting--;
          sleepers.delete(task);
        } else removeFromQueue(task);
        const g = task.gen;
        const err = new Error('cancelled: ' + task.label);
        /** @type {any} */ (err).cancelled = true;
        finish(task, 'cancelled', err);
        if (g && typeof g.return === 'function') {
          try {
            g.return(undefined);
          } catch (e) { /* cleanup errors in a cancelled task are not interesting */ }
        }
        notifyIdle();
      },
    };
    queue.push(task);
    return task;
  }

  /** @type {Scheduler} */
  const api = {
    stats,
    get budget() {
      return budget;
    },
    get pending() {
      return queue.length + waiting;
    },
    setBudget(ms) {
      budget = Math.max(0, Number(ms) || 0);
    },
    get owner() {
      return owner;
    },
    set owner(tag) {
      owner = tag === undefined ? null : tag;
    },
    cancelOwned(tag) {
      const mine = [];
      for (let i = 0; i < queue.length; i++) if (queue[i].owner === tag) mine.push(queue[i]);
      for (const t of sleepers) if (t.owner === tag) mine.push(t);
      for (let i = 0; i < mine.length; i++) mine[i].cancel();
      return mine.length;
    },
    addTask,
    add(src, opts = {}) {
      let task;
      const p = /** @type {any} */ (new Promise((resolve, reject) => {
        task = addTask(src, {
          priority: opts.priority,
          label: opts.label,
          onDone(t) {
            if (t.state === 'done') resolve(t.result);
            else {
              if (t.state === 'failed') onError(t.label, t.error);
              reject(t.error);
            }
          },
        });
      }));
      // Failures are already reported through onError; keep fire-and-forget callers from
      // also triggering an unhandledrejection.
      p.catch(() => {});
      p.task = task;
      p.cancel = () => task.cancel();
      return p;
    },
    run(budgetMs) {
      const limit = budgetMs === undefined ? budget : budgetMs;
      if (queue.length === 0 || !(limit > 0)) {
        stats.lastMs = 0;
        return 0;
      }
      const t0 = now();
      let task = best(null);
      while (task) {
        const alive = slice(task);
        if (now() - t0 >= limit) break;
        // Re-pick every slice: priorities can change and higher-priority work may have arrived.
        task = alive && queue.length === 1 ? task : best(null);
      }
      const ms = now() - t0;
      stats.lastMs = ms;
      if (ms > stats.maxMs) stats.maxMs = ms;
      notifyIdle();
      return ms;
    },
    flush(filter, maxMs = 20000) {
      const t0 = now();
      let done = 0;
      let task = best(filter || null);
      while (task) {
        while (slice(task)) { /* run this task to its end or to a sleep */ }
        if (task.state !== 'waiting') done++;
        if (now() - t0 > maxMs) break;
        task = best(filter || null);
      }
      notifyIdle();
      return done;
    },
    idle() {
      if (queue.length === 0 && waiting === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
  return api;
}

export default createScheduler;
