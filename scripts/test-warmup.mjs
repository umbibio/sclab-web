// The worker's Python queue and the warm-up after boot (src/lib/backend/pyodide/warmup.ts) with a fake Python: steps
// that block the thread as an import does, requests as the worker's onmessage queues them (a macrotask). A request
// that arrives during the warm-up waits at most for the step importing then; the warm-up waits while requests are
// queued; an open mid-warm-up imports the rest itself and the later steps are no-ops (each module imported once);
// a failed step or request keeps the queue going; stop ends it.
//   node scripts/test-warmup.mjs
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { PyQueue, warmUp } = await import(pathToFileURL(join(root, 'src/lib/backend/pyodide/warmup.ts')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);

/** Block the thread for `ms` (an import holds Pyodide's one thread). */
const block = (ms) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const NAMES = ['dateutil', 'pytz', 'pandas', 'h5py', 'zarr', 'anndata', 'sclab._io', 'sclab.session', 'sclab.methods'];

/** A fake interpreter: sys.modules, the log of what ran, steps of `stepMs`. */
function fakePython(stepMs = 20) {
  const modules = new Set();
  const log = [];
  const imports = new Map(); // module -> times its code ran
  const importOne = (name) => {
    if (modules.has(name)) return 0;
    block(stepMs);
    modules.add(name);
    imports.set(name, (imports.get(name) ?? 0) + 1);
    return stepMs;
  };
  const step = (name) => {
    log.push(`warm:${name}`);
    importOne(name);
  };
  return { modules, log, imports, importOne, step };
}

// ---------------------------------------------------------------- PyQueue

{
  const q = new PyQueue();
  const order = [];
  eq(q.busy, false, 'queue: idle at start');
  const a = q.user(async () => {
    order.push('a');
    await later(5);
    throw new Error('a failed');
  });
  const b = q.user(() => order.push('b'));
  const c = q.add(() => order.push('c'));
  eq(q.busy, true, 'queue: busy with requests queued');
  const [ra] = await Promise.allSettled([a, b, c]);
  eq([ra.status, ra.reason.message], ['rejected', 'a failed'], 'queue: the caller gets the rejection');
  eq(order, ['a', 'b', 'c'], 'queue: in order, a failure does not stop the queue');
  eq(q.busy, false, 'queue: idle again');
  // the count drops before the queue moves on: a task after a request sees it idle
  const q2 = new PyQueue();
  void q2.user(() => later(2));
  eq(await q2.add(() => q2.busy), false, 'queue: a request is not busy for the task after it');
}

// ---------------------------------------------------------------- a request during the warm-up

{
  const STEP = 25;
  const fp = fakePython(STEP);
  const q = new PyQueue();
  let arrived = 0;
  let started = 0;
  let stepsBetween = -1;
  const warm = warmUp(NAMES, fp.step, q, {
    onStep: (name) => {
      // while 'pandas' imports a message arrives (delivered once the thread is free, as onmessage)
      if (name !== 'pandas') return;
      setTimeout(() => {
        arrived = performance.now();
        const before = fp.log.length;
        void q.user(() => {
          started = performance.now();
          stepsBetween = fp.log.length - before;
          fp.log.push('user:env.info');
        });
      }, 0);
    },
  });
  const r = await warm;
  ok(started > 0, 'a request during the warm-up runs');
  eq(stepsBetween, 0, 'it runs before any further warm-up step');
  ok(started - arrived < STEP, `it waits less than a step once delivered (${(started - arrived).toFixed(1)} ms)`);
  const i = fp.log.indexOf('user:env.info');
  eq(fp.log[i - 1], 'warm:pandas', 'it ran right after the step that was importing');
  eq([r.steps, fp.imports.size], [NAMES.length, NAMES.length], 'the warm-up goes on to the end after it');
}

// ---------------------------------------------------------------- requests queued: the warm-up waits for all of them

{
  const fp = fakePython(5);
  const q = new PyQueue();
  // three requests already queued when the warm-up starts, one of them slow and async (a download)
  void q.user(() => fp.log.push('user:1'));
  void q.user(async () => {
    await later(30);
    fp.log.push('user:2');
  });
  void q.user(() => fp.log.push('user:3'));
  // and one more while those run (after the slow one started)
  setTimeout(() => void q.user(() => fp.log.push('user:4')), 10);
  await warmUp(NAMES.slice(0, 3), fp.step, q);
  eq(fp.log, ['user:1', 'user:2', 'user:3', 'user:4', 'warm:dateutil', 'warm:pytz', 'warm:pandas'], 'no step while requests are queued');
}

// ---------------------------------------------------------------- dataset.open mid-warm-up

{
  const fp = fakePython(10);
  const q = new PyQueue();
  let opened = null;
  const steps = [];
  const timed = (name) => {
    const t = performance.now();
    fp.step(name);
    steps.push([name, performance.now() - t]);
  };
  const warm = warmUp(NAMES, timed, q, {
    onStep: (name) => {
      if (name !== 'h5py') return;
      setTimeout(() => {
        // dataset.open imports what it needs (all of NAMES), the ones the warm-up imported cost nothing
        void q.user(() => {
          const t = performance.now();
          for (const m of NAMES) fp.importOne(m);
          opened = { ms: performance.now() - t };
          fp.log.push('user:dataset.open');
        });
      }, 0);
    },
  });
  const r = await warm;
  ok(opened, 'dataset.open during the warm-up works');
  eq([...fp.imports.values()].every((c) => c === 1), true, 'each module imported once (no double work)');
  const after = steps.slice(steps.findIndex(([name]) => name === 'h5py') + 1);
  ok(after.length && after.every(([, ms]) => ms < 5), `the steps after the open are no-ops (${after.map(([, ms]) => ms.toFixed(1)).join(', ')} ms)`);
  const openIdx = fp.log.indexOf('user:dataset.open');
  eq(fp.log.slice(openIdx - 1, openIdx + 1), ['warm:h5py', 'user:dataset.open'], 'the open ran right after the step in progress');
  ok(opened.ms >= 10 * (NAMES.length - 4) && opened.ms < 10 * NAMES.length, 'the open imported only what was missing');
  eq(r.steps, NAMES.length, 'the warm-up still ends');
}

// ---------------------------------------------------------------- failures, stop

{
  const fp = fakePython(1);
  const q = new PyQueue();
  const r = await warmUp(['a', 'bad', 'b'], (name) => {
    if (name === 'bad') throw new Error('ImportError');
    fp.step(name);
  }, q);
  eq([r.steps, [...fp.modules]], [3, ['a', 'b']], 'a failed step is skipped');
  let stop = false;
  const r2 = await warmUp(['c', 'd', 'e'], (name) => {
    fp.step(name);
    if (name === 'd') stop = true;
  }, q, { stop: () => stop });
  eq([r2.steps, fp.modules.has('e')], [2, false], 'stop ends the warm-up before the next step');
  eq(await q.user(() => 'after'), 'after', 'the queue works after the warm-up');
}

console.log(`test:warmup · ${n} checks passed`);
