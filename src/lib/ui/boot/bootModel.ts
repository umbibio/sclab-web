// Text and state for the boot strip and the boot screen, derived from the runtime store.
// Wording follows Boot.dc.html and Picker.dc.html. Call these inside $derived so they track the store.
import type { BootPhase } from '../../backend';
import { BROWSERS, browser } from '../../state/browser';
import { clock, fmtDuration, fmtMB } from '../../state/clock.svelte';
import { PHASES, PHASE_TITLE, runtime, type PhaseStatus } from '../../state/runtime.svelte';
import type { Status } from '../common/StatusIcon.svelte';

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
  const retry = { label: 'Retry', run: () => runtime.retry() };
  if (runtime.status === 'failed') {
    const ph = PHASES[Math.max(0, runtime.failedIndex)];
    const msg = runtime.error ? firstLine(runtime.error.message) : '';
    return { tone: 'fail', shape: 'failed', title: 'Python did not start', detail: `${FAIL_SHORT[ph]} failed${msg ? `: ${msg}` : ''}.`, action: retry };
  }
  if (runtime.status === 'ready') {
    return { tone: 'ok', shape: 'ok', title: 'Python ready', measure: bootTotal(), detail: envLine() };
  }
  const cur = PHASES[runtime.currentIndex];
  if (cur === 'isolation') {
    return { tone: 'run', shape: 'running', title: 'Installing service worker', detail: 'First visit only. Page reloads once.', bar: 'ind' };
  }
  if (cur === 'download') {
    const ph = runtime.phases.download;
    if (ph.total) {
      const pct = Math.round(((ph.done ?? 0) / ph.total) * 100);
      return {
        tone: 'run',
        shape: 'running',
        title: 'Downloading runtime',
        measure: `${pct}%`,
        detail: `${fmtMB(ph.done ?? 0)} of ${fmtMB(ph.total)} MB. Later visits use the browser cache if available.`,
        bar: 'det',
        pct,
      };
    }
    return { tone: 'run', shape: 'running', title: 'Downloading runtime', detail: 'Later visits use the browser cache if available.', bar: 'ind' };
  }
  return {
    tone: 'run',
    shape: 'running',
    title: 'Starting Python',
    measure: fmtDuration(phaseSeconds('start')),
    detail: `Importing sclab. Expected ${B.range} in ${B.name}.`,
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
  if (p === 'isolation') {
    if (st === 'running') return 'Enables cross-origin isolation for instant Cancel.';
    if (st === 'failed') return 'Service worker install failed.';
    if (st === 'skipped') return 'Not active: service workers are blocked in this window. Use Stop instead of Cancel.';
    if (st === 'ok') return 'Installed.';
    return 'Enables instant Cancel.';
  }
  if (p === 'download') {
    if (st === 'running') return 'Later visits use the browser cache if available.';
    if (st === 'failed') return 'Download stopped.';
    if (st === 'ok') return ph.total ? `${fmtMB(ph.total)} MB downloaded.` : '';
    return '';
  }
  if (p === 'start') {
    if (st === 'running') return `Running import sclab. No percentage available. Expected ${B.range} in ${B.name}.`;
    if (st === 'failed') return 'import sclab failed.';
    if (st === 'ok') return 'Python and sclab loaded.';
    return 'Runs import sclab. Shows elapsed time, no percentage.';
  }
  return '';
}

function measureOf(p: BootPhase, st: PhaseStatus): string {
  if (st === 'skipped' || st === 'todo') return '';
  const ph = runtime.phases[p];
  if (p === 'download' && ph.total && (st === 'running' || st === 'failed')) return `${fmtMB(ph.done ?? 0)} of ${fmtMB(ph.total)} MB`;
  if (p === 'ready') return st === 'ok' ? bootTotal() : '';
  return fmtDuration(phaseSeconds(p));
}

export function phaseRows(): PhaseRow[] {
  return PHASES.map((p, i) => {
    const st = runtime.phases[p].status;
    const ph = runtime.phases[p];
    const det = p === 'download' && st === 'running' && !!ph.total;
    return {
      phase: p,
      num: `Phase ${i + 1}`,
      title: PHASE_TITLE[p],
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
  if (runtime.status === 'ready') return { title: 'sclab is ready', subtitle: `Python started in ${bootTotal()}.`, overall: 'Ready', kind: 'ok' };
  if (runtime.status === 'failed') {
    const i = Math.max(0, runtime.failedIndex);
    return {
      title: 'sclab could not start',
      subtitle: `Phase ${i + 1} of 4 failed: ${PHASE_TITLE[PHASES[i]]}.`,
      overall: `Phase ${i + 1} of 4 failed`,
      kind: 'failed',
    };
  }
  const i = runtime.currentIndex;
  if (PHASES[i] === 'isolation')
    return { title: 'First-time setup', subtitle: 'Installs a service worker. Later starts are faster.', overall: 'Phase 1 of 4', kind: 'running' };
  if (PHASES[i] === 'download') return { title: 'Starting sclab', subtitle: 'Downloading the Python runtime.', overall: `Phase ${i + 1} of 4`, kind: 'running' };
  return { title: 'Starting sclab', subtitle: 'Loading Python in this browser.', overall: `Phase ${i + 1} of 4`, kind: 'running' };
}

export const CAUSES: { name: string; text: string; phase: BootPhase | '' }[] = [
  { name: 'Network.', text: 'Download interrupted or blocked by a filter. Check the connection and retry.', phase: 'download' },
  { name: 'Blocked service worker.', text: 'Private windows can block service workers. Use a normal window.', phase: 'isolation' },
  { name: 'Out of memory.', text: 'Browser could not allocate memory for Python. Close other tabs or apps and retry.', phase: 'start' },
  { name: 'Unsupported browser.', text: 'Missing WebAssembly feature. Use a current Chrome, Firefox or Safari.', phase: '' },
];
