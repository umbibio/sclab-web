// Text and state for the boot strip and the boot screen, derived from the runtime store.
// Wording follows Boot.dc.html and Picker.dc.html. Call these inside $derived so they track the store.
import { pageProfile, type BootPhase } from '../../backend';
import { HUB_SIGNED_OUT, HUB_STOPPED } from '../../backend/kernel/profile';
import { BROWSERS, browser } from '../../state/browser';
import { clock, fmtDuration, fmtMB, fmtSize } from '../../state/clock.svelte';
import { PHASES, PHASE_TITLE, runtime, type PhaseState, type PhaseStatus } from '../../state/runtime.svelte';
import type { Status } from '../common/StatusIcon.svelte';
import { viewerMode } from '../../viewer/mode';

/** The phases the boot screen lists: the viewer tier ships no service worker (vite.config.ts viewerTierPage), so it
 *  has no isolation phase to show. */
export function shownPhases(): BootPhase[] {
  return viewerMode.byAddress ? PHASES.filter((p) => p !== 'isolation') : PHASES;
}

/** A phase's number as the boot screen counts it (1-based, of shownPhases). */
export function phaseNum(p: BootPhase): number {
  return Math.max(0, shownPhases().indexOf(p)) + 1;
}

export interface StripModel {
  tone: 'run' | 'ok' | 'fail' | 'skip';
  shape: Status;
  title: string;
  detail?: string;
  measure?: string;
  bar?: 'det' | 'ind' | '';
  pct?: number;
  action?: { label: string; run: () => void };
}

const B = BROWSERS[browser];

/** Short names for the compact strip's failure line. */
const FAIL_SHORT: Record<BootPhase, string> = {
  isolation: 'Service worker install',
  download: 'Runtime download',
  start: 'Python start',
  ready: 'Python start',
};

const firstLine = (s: string) => s.split('\n')[0].trim();

/** The runtime comes from this device's cache with nothing to download (Boot board "Runtime from cache"): the worker
 *  sends total 0 (network bytes) and the cached bytes. */
const allCached = (ph: PhaseState) => ph.total === 0 && (ph.cached ?? 0) > 0;
/** "· 41 MB from cache" when part of the runtime came from the cache (a new release reusing unchanged files). */
const cachedTail = (ph: PhaseState) => ((ph.cached ?? 0) > 0 ? ` · ${fmtMB(ph.cached!)}\u00a0MB from cache` : '');

/** What phase 2 does this run (Boot board RT_TITLE): downloads everything (nothing cached), loads from the cache (all
 *  cached) or updates (part cached: a new release). Before the worker's first report: downloading. */
const RT_TITLE = { none: 'Downloading the Python runtime', full: 'Loading the Python runtime', part: 'Updating the Python runtime' };
function runtimeMode(): keyof typeof RT_TITLE {
  const ph = runtime.phases.download;
  if ((ph.cached ?? 0) <= 0) return 'none';
  return ph.total === 0 ? 'full' : 'part';
}

/** A phase's title on the boot screen (its row, the failure line): phase 2 names the variant that ran. */
export function phaseTitle(p: BootPhase): string {
  return p === 'download' ? RT_TITLE[runtimeMode()] : PHASE_TITLE[p];
}

export function envLine(): string {
  const env = runtime.env;
  if (!env) return '';
  return env.pyodide ? `sclab ${env.sclab}, Pyodide ${env.pyodide}` : `sclab ${env.sclab}, Python ${env.python}`;
}

export function bootTotal(): string {
  return fmtDuration((runtime.endedAt - runtime.startedAt) / 1000);
}

function phaseSeconds(p: BootPhase): number {
  const ph = runtime.phases[p];
  if (!ph.startedAt) return 0;
  return ((ph.endedAt ?? clock.now) - ph.startedAt) / 1000;
}

/** The compact strip beside the picker (and on the boot screen). */
export function stripModel(): StripModel {
  // a Jupyter kernel runs Python: the browser's runtime isn't started
  if (runtime.backend.kind === 'kernel' && runtime.status === 'ready') return { tone: 'skip', shape: 'skipped', title: 'Skipped', detail: 'Not needed with a Jupyter kernel' };
  const retry = { label: 'Retry', run: () => runtime.retry() };
  if (runtime.status === 'failed') {
    const ph = PHASES[Math.max(0, runtime.failedIndex)];
    const msg = runtime.error ? firstLine(runtime.error.message) : '';
    return { tone: 'fail', shape: 'failed', title: 'Python did not start', detail: `${FAIL_SHORT[ph]} failed${msg ? ` · ${msg}` : ''}`, action: retry };
  }
  if (runtime.status === 'ready') {
    return { tone: 'ok', shape: 'ok', title: 'Python ready', measure: bootTotal(), detail: envLine() };
  }
  const cur = PHASES[runtime.currentIndex];
  if (cur === 'isolation') {
    return { tone: 'run', shape: 'running', title: 'Installing service worker', detail: 'First visit only · page reloads once', bar: 'ind' };
  }
  if (cur === 'download') {
    const ph = runtime.phases.download;
    if (allCached(ph)) return { tone: 'run', shape: 'running', title: 'Reading the runtime', detail: 'From cache', bar: 'ind' };
    if (ph.total && ph.done) {
      const pct = Math.min(100, Math.round(((ph.done ?? 0) / ph.total) * 100));
      return {
        tone: 'run',
        shape: 'running',
        title: runtimeMode() === 'part' ? 'Updating runtime' : 'Downloading runtime',
        measure: `${pct}%`,
        detail: `${fmtMB(ph.done ?? 0)} of ${fmtMB(ph.total)}\u00a0MB${cachedTail(ph) || ' · later visits use the browser cache'}`,
        bar: 'det',
        pct,
      };
    }
    return { tone: 'run', shape: 'running', title: 'Downloading runtime', detail: 'Later visits use the browser cache', bar: 'ind' };
  }
  return {
    tone: 'run',
    shape: 'running',
    title: 'Starting Python',
    measure: fmtDuration(phaseSeconds('start')),
    detail: B.range ? `Importing sclab · expected ${B.range} in ${B.name}` : 'Importing sclab',
    bar: 'ind',
  };
}

// ---------------------------------------------------------------- boot screen

export interface PhaseRow {
  phase: BootPhase;
  num: string;
  title: string;
  status: PhaseStatus;
  stateText: string;
  detail: string;
  measure: string;
  bar: 'det' | 'ind' | '';
  pct: number;
}

const STATE_TEXT: Record<PhaseStatus, string> = { ok: 'Done', running: 'Running', failed: 'Failed', todo: 'Waiting', skipped: 'Skipped' };

function detailOf(p: BootPhase, st: PhaseStatus): string {
  const ph = runtime.phases[p];
  if (runtime.backend.kind === 'kernel' && st === 'skipped')
    return p === 'isolation' ? 'Not needed with a Jupyter kernel · Cancel interrupts the kernel' : 'Not needed with a Jupyter kernel';
  if (p === 'isolation') {
    if (st === 'running') return 'Cross-origin isolation for instant Cancel';
    if (st === 'failed') return 'Service worker install failed';
    if (st === 'skipped') return 'Not active · service workers blocked in this window · Stop instead of Cancel';
    if (st === 'ok') return 'Installed';
    return 'For instant Cancel';
  }
  if (p === 'download') {
    if (st === 'running') {
      if (allCached(ph)) return 'From cache · nothing to download';
      return cachedTail(ph).slice(3) || 'Later visits use the browser cache';
    }
    if (st === 'failed') return 'Download stopped';
    if (st === 'ok') {
      if (allCached(ph)) return 'From cache · nothing downloaded';
      // part from the cache: the download may be a few KB (one changed wheel), so its own unit
      if (ph.total && (ph.cached ?? 0) > 0) return `${fmtSize(ph.total)} downloaded${cachedTail(ph)}`;
      return ph.total ? `${fmtMB(ph.total)}\u00a0MB downloaded${cachedTail(ph)}` : '';
    }
    return '';
  }
  if (p === 'start') {
    if (st === 'running') return `Loading sclab · no percentage${B.range ? ` · expected ${B.range} in ${B.name}` : ''}`;
    if (st === 'failed') return 'Loading sclab failed';
    if (st === 'ok') return 'Python and sclab loaded';
    return 'Loads sclab · elapsed time, no percentage';
  }
  return '';
}

function measureOf(p: BootPhase, st: PhaseStatus): string {
  if (st === 'skipped' || st === 'todo') return '';
  const ph = runtime.phases[p];
  if (p === 'download' && allCached(ph)) return st === 'ok' ? 'from cache' : st === 'running' ? '' : fmtDuration(phaseSeconds(p));
  if (p === 'download' && ph.total && (st === 'running' ? !!ph.done : st === 'failed')) return `${fmtMB(ph.done ?? 0)} of ${fmtMB(ph.total)}\u00a0MB`;
  if (p === 'ready') return st === 'ok' ? bootTotal() : '';
  return fmtDuration(phaseSeconds(p));
}

export function phaseRows(): PhaseRow[] {
  return shownPhases().map((p, i) => {
    const st = runtime.phases[p].status;
    const ph = runtime.phases[p];
    const det = p === 'download' && st === 'running' && !!ph.total && !!ph.done;
    return {
      phase: p,
      num: `Phase ${i + 1}`,
      title: phaseTitle(p),
      status: st,
      stateText: STATE_TEXT[st],
      detail: detailOf(p, st),
      measure: measureOf(p, st),
      bar: det ? 'det' : st === 'running' ? 'ind' : '',
      pct: det ? Math.round(((ph.done ?? 0) / (ph.total ?? 1)) * 100) : 0,
    };
  });
}

export function headline(): { title: string; subtitle: string; overall: string; kind: 'running' | 'ok' | 'failed' } {
  if (runtime.backend.kind === 'kernel') {
    if (runtime.status === 'ready') return { title: 'Using a Jupyter kernel', subtitle: 'Data picker ready', overall: 'Ready', kind: 'ok' };
    if (runtime.status === 'failed') {
      const i = Math.max(0, runtime.failedIndex);
      return { title: "Can't reach the kernel", subtitle: '', overall: `Phase ${i + 1} of 4 failed`, kind: 'failed' };
    }
    return { title: 'Starting sclab', subtitle: `Connecting to ${runtime.kernelHost}`, overall: `Phase ${runtime.currentIndex + 1} of 4`, kind: 'running' };
  }
  if (runtime.status === 'ready') return { title: 'sclab is ready', subtitle: `Python started in ${bootTotal()}`, overall: 'Ready', kind: 'ok' };
  const n = shownPhases().length;
  if (runtime.status === 'failed') {
    const p = PHASES[Math.max(0, runtime.failedIndex)];
    return {
      title: "sclab can't start",
      subtitle: `Phase ${phaseNum(p)} of ${n} failed · ${phaseTitle(p)}`,
      overall: `Phase ${phaseNum(p)} of ${n} failed`,
      kind: 'failed',
    };
  }
  const i = runtime.currentIndex;
  if (PHASES[i] === 'isolation')
    return { title: 'First-time setup', subtitle: 'Installs a service worker · later starts are faster', overall: `Phase 1 of ${n}`, kind: 'running' };
  if (PHASES[i] === 'download') return { title: 'Starting sclab', subtitle: phaseTitle('download'), overall: `Phase ${phaseNum('download')} of ${n}`, kind: 'running' };
  return { title: 'Starting sclab', subtitle: 'Loading Python in this browser', overall: `Phase ${phaseNum(PHASES[i])} of ${n}`, kind: 'running' };
}

export const CAUSES: { name: string; text: string; phase: BootPhase | '' }[] = [
  { name: 'Network', text: 'Download interrupted or blocked by a filter · check the connection', phase: 'download' },
  { name: 'Blocked service worker', text: 'Private windows can block service workers · use a normal window', phase: 'isolation' },
  { name: 'Out of memory', text: 'No memory for Python · close other tabs or apps', phase: 'start' },
  { name: 'Unsupported browser', text: 'Missing WebAssembly feature · use current Chrome, Firefox or Safari', phase: '' },
];

/** A Jupyter kernel's likely causes (Boot.dc.html KERNEL_CAUSES); `likely` from the error. */
export function kernelCauses(): { name: string; text: string; likely: boolean }[] {
  const t = runtime.error?.type ?? '';
  const origin = typeof location !== 'undefined' ? location.origin : '<this origin>';
  // served by a JupyterHub server: same origin (no token, no allowed origin); the Hub's own lapses instead
  if (pageProfile()?.hub)
    return [
      { name: HUB_SIGNED_OUT, text: 'Sign in again', likely: t === 'KernelAuth' },
      { name: HUB_STOPPED, text: 'Start it from the Hub control panel', likely: t === 'KernelServerStopped' },
      { name: `Can't reach ${runtime.kernelHost}`, text: 'Reload the page', likely: t === 'KernelUnreachable' },
    ];
  return [
    { name: `Can't reach ${runtime.kernelHost}`, text: 'Start Jupyter there', likely: t === 'KernelUnreachable' },
    { name: 'Wrong token', text: 'Copy it from the Jupyter start-up output', likely: t === 'KernelAuth' },
    { name: 'Origin not allowed', text: `Restart Jupyter with --ServerApp.allow_origin=${origin}`, likely: t === 'KernelOrigin' },
  ];
}

/** The boot screen's likely causes: the browser's, or a kernel's. */
export function bootCauses(): { name: string; text: string; likely: boolean }[] {
  if (runtime.backend.kind === 'kernel') return kernelCauses();
  const ph = PHASES[Math.max(0, runtime.failedIndex)];
  const shown = shownPhases();
  return CAUSES.filter((c) => c.phase === '' || shown.includes(c.phase)).map((c) => ({ name: c.name, text: c.text, likely: c.phase === ph }));
}
