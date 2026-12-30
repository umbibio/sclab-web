// When Python starts in the viewer tier (sclab-web-mockups/embed-viewer/SPEC.md §3.10), and its state for the page:
// the top bar's status ("Starting Python · 40%", "Python didn't start" with Retry), the controls that wait for it.
// Python (lazyBackend.ts) is never started at first paint. By default it starts in the background once the first plot
// has drawn (START_AFTER_FIRST_PLOT: after the paint, in idle time, never ahead of the plot's own reads), so About,
// labels, Cite and Code fill in without a click (user decision 2026-12-28: kept as the default). Before that, or with
// the switch off, it starts on the first need (Run, a stored result that needs it) or on a hint: Analyze or the + menu
// opened, cells selected, the pointer resting 300 ms on (or the focus reaching) a control that needs Python
// (`use:needsPython`).
import { plotDrawn } from '../plot/firstDraw';
import type { LazyBackend, PyPhase } from './lazyBackend';

/**
 * The background start (the default, user decision 2026-12-28): Python downloads and starts by itself once the first
 * plot has drawn, after the paint and in idle time. Set to false to drop it; the need-or-hint rule then applies alone.
 */
export const START_AFTER_FIRST_PLOT = true;

/**
 * Dev server only (dropped from builds): `?py=hint` leaves out the background start (Python on need or hint only);
 * `?py=fail` makes Python fail to start (the failure states). Never read in a build.
 */
export function devPy(): 'hint' | 'fail' | '' {
  if (!import.meta.env.DEV || typeof location === 'undefined') return '';
  const v = new URLSearchParams(location.search).get('py');
  return v === 'hint' || v === 'fail' ? v : '';
}

/** A hint's pointer must rest this long on a control that needs Python (ms). */
export const HINT_REST_MS = 300;

/** The background start waits at most this long for idle time after the first plot (ms). */
export const IDLE_WAIT_MS = 2000;

/** Why Python was started (tests, the log). */
export type StartWhy = 'need' | 'hint' | 'background' | 'retry';

class Python {
  /** the viewer tier's backend; null: Python runs as usual (the full app, a listed .h5ad) */
  lazy = $state.raw<LazyBackend | null>(null);
  phase = $state<PyPhase>('idle');
  pct = $state(0);
  /** the error's first line ("Python didn't start"'s tooltip) */
  error = $state('');
  /** the starts asked for, in order (tests) */
  readonly why: StartWhy[] = [];
  private armed = false;
  private offDrawn: (() => void) | null = null;
  private offState: (() => void) | null = null;
  private readyFns: (() => void)[] = [];

  /** The tier's backend in zarr mode: its state mirrored here; the background start armed. */
  attach(b: LazyBackend) {
    this.offState?.();
    this.lazy = b;
    const sync = () => {
      const s = b.state;
      const was = this.phase;
      this.phase = s.phase;
      this.pct = s.pct;
      this.error = s.error;
      if (s.phase === 'ready' && was !== 'ready') for (const fn of this.readyFns) fn();
    };
    this.offState = b.onState(sync);
    sync();
    if (START_AFTER_FIRST_PLOT && devPy() !== 'hint') this.arm();
  }

  /** Called each time Python is ready (a first start, a restart): the page fills in what waited for it. */
  onReady(fn: () => void) {
    this.readyFns.push(fn);
  }

  /** In the tier with a Zarr store: Python is started lazily (else the app's usual boot did it). */
  get lazyOn(): boolean {
    return this.lazy?.mode === 'zarr';
  }

  get starting(): boolean {
    return this.phase === 'starting';
  }
  get ready(): boolean {
    return !this.lazyOn || this.phase === 'ready';
  }
  get failed(): boolean {
    return this.lazyOn && this.phase === 'failed';
  }

  private go(why: StartWhy): Promise<void> {
    const b = this.lazy;
    if (!b || b.mode !== 'zarr') return Promise.resolve();
    if (this.phase === 'ready') return Promise.resolve();
    // a failure stays until Retry: a hint doesn't start it again
    if (this.phase === 'failed' && why !== 'retry' && why !== 'need') return Promise.reject(new Error(this.error));
    if (this.phase !== 'starting') this.why.push(why);
    return b.start();
  }

  /** A hint: Python starts if it hasn't (nothing waits for it). */
  hint() {
    void this.go('hint').catch(() => {});
  }

  /** A need (Run, a stored result): Python starts if it hasn't; resolves when it is ready. */
  need(): Promise<void> {
    return this.go('need');
  }

  retry(): Promise<void> {
    return this.go('retry');
  }

  /** The background start: once the first plot has drawn (or shows why it can't), after the paint, in idle time. */
  private arm() {
    if (this.armed) return;
    this.armed = true;
    const start = () => {
      this.offDrawn?.();
      this.offDrawn = null;
      afterPaint(() => {
        if (this.phase === 'idle') void this.go('background').catch(() => {});
      });
    };
    const offs = [plotDrawn.on(start), plotDrawn.onFail(start)];
    this.offDrawn = () => offs.forEach((f) => f());
  }

  /** Tests: forget the backend and the starts. */
  reset() {
    this.offState?.();
    this.offState = null;
    this.offDrawn?.();
    this.offDrawn = null;
    this.armed = false;
    this.lazy = null;
    this.phase = 'idle';
    this.pct = 0;
    this.error = '';
    this.why.length = 0;
    this.readyFns = [];
  }
}

/** `fn` after the next paint, in idle time (at most IDLE_WAIT_MS later). */
function afterPaint(fn: () => void) {
  const g = globalThis as typeof globalThis & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number };
  const idle = () => (g.requestIdleCallback ? g.requestIdleCallback(fn, { timeout: IDLE_WAIT_MS }) : setTimeout(fn, 50));
  if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(() => g.requestAnimationFrame(idle));
  else setTimeout(idle, 0);
}

export const python = new Python();

/**
 * A control that needs Python: the pointer resting HINT_REST_MS on it, or the focus reaching it, is a hint. While Python
 * didn't start, the control says so (title "Needs Python · it didn't start", aria-disabled): see `pyOff`.
 */
export function needsPython(node: HTMLElement) {
  let t: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (t) clearTimeout(t);
    t = null;
  };
  const enter = () => {
    clear();
    t = setTimeout(() => python.hint(), HINT_REST_MS);
  };
  const focus = () => python.hint();
  node.addEventListener('pointerenter', enter);
  node.addEventListener('pointerleave', clear);
  node.addEventListener('focusin', focus);
  return {
    destroy() {
      clear();
      node.removeEventListener('pointerenter', enter);
      node.removeEventListener('pointerleave', clear);
      node.removeEventListener('focusin', focus);
    },
  };
}
