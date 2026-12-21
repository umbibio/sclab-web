// The step header's strip and the top-bar job chip (docs/contracts/progress-strip.md). Pure: what a step's strip shows
// from its own state only (its run, its place in the queue, its file upload, its last run), never another step's run;
// and the chip's text. StepStrip.svelte and TopBar.svelte read the stores and pass them here.
import { fmtAgo } from '../nb';
import { DET_TEXT } from './doubletMulti';
import { QUEUE_TEXT } from './queueModel';

export const STRIP_TEXT = {
  never: 'Not run yet',
  ran: (ago: string, tail: string) => `Ran ${ago}${tail ? ` · ${tail}` : ''}`,
  ranBare: 'Ran',
  changed: 'settings changed',
  running: (stage: string, clock: string) => `Running · ${stage ? `${stage} · ` : ''}${clock}`,
  stopping: (clock: string) => `Stopping · ${clock}`,
  seeJobs: 'see jobs',
  cancel: 'Cancel',
  failed: (line: string) => `Failed · ${line}`,
  details: 'Details',
  copy: 'Copy',
  copied: 'Copied',
  stopped: (clock: string) => (clock ? `Stopped · ${clock}` : 'Stopped'),
  /** the chip: "PCA · 1:23 · 2 queued"; Doublet detection with several methods: "Doublet detection · 1 of 2 · 1:23" */
  chip: (label: string, clock: string, queued: number, part = '') => `${label}${part ? ` · ${part}` : ''} · ${clock}${queued ? ` · ${queued} queued` : ''}`,
  opening: (name: string) => `Opening ${name}`,
} as const;

/** "0:42", "1:23", "1:02:03". */
export function fmtClock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** "9.7 s" under 10 s, whole seconds above (steps.fmtSec, kept here so the strip stays pure). */
const fmtSecs = (s: number) => (s < 10 ? `${s.toFixed(1)}\u00a0s` : `${Math.round(s)}\u00a0s`);

/** A phase name mid-line: "Computing neighbors" → "computing neighbors"; an acronym stays ("UMAP 2D"). */
export const midLine = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);

/** The first line of a run's error: "ValueError: X_pca missing"; an install's whole line. */
export function errorLine(e: { type: string; message: string } | undefined, install = false): string {
  if (!e) return '';
  const first = e.message.split('\n')[0];
  return install || !e.type ? first : `${e.type}: ${first}`;
}

/** The full error for the Details popover: the message, then the traceback. */
export function errorFull(e: { type: string; message: string; traceback?: string } | undefined, install = false): string {
  if (!e) return '';
  const head = install || !e.type ? e.message : `${e.type}: ${e.message}`;
  return e.traceback ? `${head}\n\n${e.traceback}` : head;
}

export interface StripRunning {
  /** the job's phase (steps.job.phase) */
  phase: 'installing' | 'saving' | 'running' | 'cancelling' | 'native' | 'restoring';
  secs: number;
  /** sclab's phase, or UMAP's part ("UMAP 2D · 1 of 2"), '' none */
  stage: string;
  /** 0..1, null when unknown (the bar slides) */
  progress: number | null;
  /** Python can be interrupted here (no Cancel without it: Stop is a decision, in the tray) */
  interrupt: boolean;
}

export interface StripFile {
  /** "Downloading table · 12 of 34 MB" */
  text: string;
  progress: number | null;
  cancel: boolean;
}

export interface StripRun {
  st: 'ok' | 'failed' | 'cancelled';
  time?: number;
  at?: number;
  error?: { type: string; message: string; traceback?: string };
  install?: boolean;
  /** Doublet detection: the method that failed while the others' results stand ("Failed · doubletdetection · ...") */
  method?: string;
}

export interface StripInput {
  /** this step's own job, null when it isn't running (another step's run never comes here) */
  running: StripRunning | null;
  /** this step's file upload (Attach Metadata's table) */
  file: StripFile | null;
  /** queued: its place (the running step is 1st) and the step before it */
  queued: { pos: number; after: string } | null;
  /** why the queue didn't run it ('' it did, or it wasn't queued) */
  notRun: string;
  /** its last run */
  run: StripRun | null;
  /** its settings differ from its last run's */
  changed: boolean;
  now: number;
}

export type StripState = 'never' | 'done' | 'queued' | 'running' | 'attention' | 'stopping' | 'file' | 'failed' | 'notrun' | 'stopped';

export interface StripView {
  state: StripState;
  tone: 'muted' | 'ink' | 'warn' | 'danger';
  icon: 'check' | 'clock' | '';
  text: string;
  /** "see jobs" after the text: opens the tray */
  seeJobs: boolean;
  /** Cancel on the right: shown; `cancelOff`: shown disabled (already stopping) */
  cancel: boolean;
  cancelOff: boolean;
  /** "Remove from queue" on the right */
  remove: boolean;
  /** the Details popover's text ('' no Details) */
  details: string;
  /** the 2 px bar along the bottom edge: null none; progress null slides */
  bar: { progress: number | null } | null;
  /** tooltip of the text */
  tip: string;
}

const view = (v: Partial<StripView> & Pick<StripView, 'state' | 'text'>): StripView => ({
  tone: 'muted',
  icon: '',
  seeJobs: false,
  cancel: false,
  cancelOff: false,
  remove: false,
  details: '',
  bar: null,
  tip: '',
  ...v,
});

/** What a step's strip shows: its own run first, then its upload, its place in the queue, why the queue left it out,
 *  its last run; else "Not run yet". */
export function stripView(o: StripInput): StripView {
  const r = o.running;
  if (r) {
    const clock = fmtClock(r.secs);
    const bar = { progress: r.progress == null ? null : Math.min(1, Math.max(0, r.progress)) };
    if (r.phase === 'native' || r.phase === 'restoring')
      return view({ state: 'attention', tone: 'warn', text: STRIP_TEXT.running('', clock), seeJobs: true, cancel: r.phase === 'native', cancelOff: true, bar });
    if (r.phase === 'cancelling') return view({ state: 'stopping', tone: 'ink', text: STRIP_TEXT.stopping(clock), cancel: true, cancelOff: true, bar });
    // "Running · running PCA" says nothing more: such a phase is left out
    const stage = r.phase === 'saving' ? 'saving restore point' : /^running\b/i.test(r.stage) ? '' : midLine(r.stage);
    const canCancel = r.interrupt && r.phase !== 'installing';
    return view({
      state: 'running',
      tone: 'ink',
      text: STRIP_TEXT.running(stage, clock),
      // no Cancel here (no interrupt in this window, or a kernel install): Stop and its confirm are in the tray
      seeJobs: !r.interrupt,
      cancel: canCancel,
      bar,
    });
  }
  if (o.file) return view({ state: 'file', tone: 'ink', text: o.file.text, cancel: o.file.cancel, bar: { progress: o.file.progress } });
  if (o.queued)
    return view({ state: 'queued', tone: 'ink', icon: 'clock', text: QUEUE_TEXT.status(o.queued.pos, o.queued.after), remove: true, tip: QUEUE_TEXT.applies });
  if (o.notRun) return view({ state: 'notrun', tone: 'warn', text: QUEUE_TEXT.notRun(o.notRun) });
  const run = o.run;
  if (run?.st === 'failed') {
    const first = errorLine(run.error, run.install) || 'Failed';
    const line = run.method ? DET_TEXT.failed(run.method, first) : first;
    return view({ state: 'failed', tone: 'danger', text: STRIP_TEXT.failed(line), details: errorFull(run.error, run.install), tip: line });
  }
  if (run?.st === 'cancelled') return view({ state: 'stopped', text: STRIP_TEXT.stopped(run.time != null ? fmtClock(run.time) : '') });
  if (run?.st === 'ok') {
    const tail = o.changed ? STRIP_TEXT.changed : run.time != null ? fmtSecs(run.time) : '';
    const text = run.at != null ? STRIP_TEXT.ran(midLine(fmtAgo(o.now - run.at)), tail) : tail ? `${STRIP_TEXT.ranBare} · ${tail}` : STRIP_TEXT.ranBare;
    return view({ state: 'done', icon: 'check', text });
  }
  return view({ state: 'never', text: STRIP_TEXT.never });
}
